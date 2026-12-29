import {
  EXTRA_SECONDS,
  type FlatStroke,
  type GameView,
  type Phase,
  type PlayerView,
  type Settings,
  type Writing,
} from '../shared/protocol.ts';
import { compact } from './compact.ts';
import type { Grade } from './grade.ts';
import { shuffled, type Deck, type Question } from './questions.ts';
import type { Reading } from './reader.ts';

/** Time left for everyone else once somebody has the answer. */
export const AFTER_FIRST = 15_000;
/** How long the answer stays up, unless everyone presses Next. */
export const REVEAL = 20_000;
/** A game ends after this many questions in a row that nobody tried. */
export const IDLE_LIMIT = 3;
/** A game ends once everyone has been gone for this long. */
export const EMPTY_LIMIT = 30_000;

export interface Summary {
  settings: Settings;
  /** Highest score first. */
  standings: { id: string; name: string; score: number }[];
  questions: { question: Question; solvedBy: string[] }[];
}

export interface GameOptions {
  questions: (deck: string) => Deck['questions'];
  /** Looked up when a game starts, so /kakitori can change them in between. */
  settings: () => Settings;
  grade: (boxes: FlatStroke[][], readings: Reading[], question: Question) => Grade;
  strokes: (kanji: string) => FlatStroke[];
  onChange: () => void;
  /** A question ended. Called just before onChange. */
  onReveal: (writing: Writing[]) => void;
  onOver: (summary: Summary) => void;
  /** Everyone has been gone for EMPTY_LIMIT. */
  onEmpty: () => void;
}

/** One channel's quiz. Everyone in it answers the same question. */
export class Game {
  readonly #options: GameOptions;
  #settings: Settings;
  #phase: Phase = 'lobby';
  #players = new Map<string, PlayerView>();
  #queue: Deck['questions'] = [];
  #question: Question | null = null;
  #number = 0;
  #asked: Summary['questions'] = [];
  /** Whether anyone tried the current question, and how many went untried. */
  #tried = false;
  #idle = 0;
  /** What each player last submitted for the current question. */
  #writing = new Map<string, FlatStroke[][]>();
  #deadline = 0;
  #timer: NodeJS.Timeout | undefined;
  #emptyTimer: NodeJS.Timeout | undefined;

  constructor(options: GameOptions) {
    this.#options = options;
    this.#settings = options.settings();
  }

  get #playing(): boolean {
    return this.#phase === 'question' || this.#phase === 'reveal';
  }

  get #present(): PlayerView[] {
    return [...this.#players.values()].filter((player) => player.connected);
  }

  /** Everyone's writing, or null while it would give the answer away. */
  get writing(): Writing[] | null {
    if (this.#phase !== 'reveal') return null;
    return [...this.#writing].map(([id, boxes]) => ({ id, boxes }));
  }

  join(id: string, name: string): void {
    clearTimeout(this.#emptyTimer);
    const player = this.#players.get(id);
    if (player) Object.assign(player, { name, connected: true });
    else {
      this.#players.set(id, { id, name, score: 0, status: 'writing', ready: false, connected: true });
    }
    this.#options.onChange();
  }

  leave(id: string): void {
    const player = this.#players.get(id);
    if (!player) return;
    // Keep scores until the next game, in case the player's connection comes back.
    if (this.#phase === 'lobby') this.#players.delete(id);
    else player.connected = false;

    if (this.#present.length) this.#moveOnIfEveryoneIsDone();
    else {
      clearTimeout(this.#emptyTimer);
      this.#emptyTimer = setTimeout(() => {
        this.end();
        this.#options.onEmpty();
      }, EMPTY_LIMIT);
      this.#emptyTimer.unref();
    }
    this.#options.onChange();
  }

  start(): void {
    if (this.#playing) return;
    const settings = this.#options.settings();
    if (settings.deck !== this.#settings.deck) this.#queue = [];
    this.#settings = settings;
    this.#idle = 0;
    this.#asked = [];
    for (const player of this.#players.values()) {
      if (player.connected) player.score = 0;
      else this.#players.delete(player.id);
    }
    this.#ask();
  }

  /** Stop now and report the scores. Does nothing between games. */
  end(): void {
    if (!this.#playing) return;
    this.#setTimer(null);
    if (this.#phase === 'question' && this.#tried) this.#record();
    this.#phase = 'over';
    const standings = [...this.#players.values()]
      .map(({ id, name, score }) => ({ id, name, score }))
      .sort((a, b) => b.score - a.score);
    if (this.#asked.length) {
      this.#options.onOver({ settings: this.#settings, standings, questions: this.#asked });
    }
    this.#options.onChange();
  }

  /** Returns null if the answer came too late or the player is already done. */
  submit(id: string, number: number, boxes: FlatStroke[][], readings: Reading[]): Grade | null {
    const player = this.#writer(id, number);
    if (!player) return null;
    this.#tried = true;
    this.#writing.set(id, compact(boxes));
    const grade = this.#options.grade(boxes, readings, this.#question!);
    if (grade.answer) {
      const first = ![...this.#players.values()].some((other) => other.status === 'correct');
      player.status = 'correct';
      player.score++;
      if (first && this.#remaining > AFTER_FIRST) this.#setTimer(AFTER_FIRST);
      this.#moveOnIfEveryoneIsDone();
      this.#options.onChange();
    }
    return grade;
  }

  giveUp(id: string, number: number): void {
    const player = this.#writer(id, number);
    if (!player) return;
    this.#tried = true;
    player.status = 'gave up';
    this.#moveOnIfEveryoneIsDone();
    this.#options.onChange();
  }

  ready(id: string, number: number): void {
    const player = this.#players.get(id);
    if (!player || this.#phase !== 'reveal' || number !== this.#number) return;
    player.ready = true;
    this.#moveOnIfEveryoneIsDone();
    this.#options.onChange();
  }

  view(): GameView {
    const question = this.#playing ? this.#question : null;
    return {
      phase: this.#phase,
      settings: this.#playing ? this.#settings : this.#options.settings(),
      number: this.#number,
      remaining: this.#playing ? this.#remaining : null,
      prompt: question && {
        before: question.before,
        reading: question.reading,
        after: question.after,
        choices: question.choices,
      },
      answer:
        question && this.#phase === 'reveal'
          ? {
              answers: question.answers,
              meaning: question.meaning,
              models: [...question.answers[0]!].map((kanji) => ({
                kanji,
                strokes: this.#options.strokes(kanji),
              })),
            }
          : null,
      players: [...this.#players.values()].sort((a, b) => b.score - a.score),
    };
  }

  /** The player, if they can still answer question `number`. */
  #writer(id: string, number: number): PlayerView | null {
    const player = this.#players.get(id);
    const open = this.#phase === 'question' && number === this.#number;
    return open && player?.status === 'writing' ? player : null;
  }

  #ask(): void {
    if (!this.#queue.length) this.#queue = shuffled(this.#options.questions(this.#settings.deck));
    const ways = [this.#queue.pop()!].flat();
    this.#question = ways[Math.floor(Math.random() * ways.length)]!;
    this.#number++;
    this.#tried = false;
    this.#writing.clear();
    for (const player of this.#players.values()) {
      player.status = 'writing';
      player.ready = false;
    }
    this.#phase = 'question';
    const extraKanji = [...this.#question.answers[0]!].length - 1;
    this.#setTimer((this.#settings.seconds + extraKanji * EXTRA_SECONDS) * 1000);
    this.#options.onChange();
  }

  #reveal(): void {
    this.#phase = 'reveal';
    this.#idle = this.#tried ? 0 : this.#idle + 1;
    this.#record();
    this.#setTimer(REVEAL);
    this.#options.onReveal(this.writing!);
    this.#options.onChange();
  }

  /** Add the current question to the results. */
  #record(): void {
    const solvedBy = [...this.#players.values()].filter((p) => p.status === 'correct').map((p) => p.id);
    this.#asked.push({ question: this.#question!, solvedBy });
  }

  #advance(): void {
    const best = Math.max(0, ...[...this.#players.values()].map((player) => player.score));
    if (best >= this.#settings.points || this.#idle >= IDLE_LIMIT) this.end();
    else this.#ask();
  }

  #moveOnIfEveryoneIsDone(): void {
    const present = this.#present;
    if (!present.length) return;
    if (this.#phase === 'question' && present.every((p) => p.status !== 'writing')) this.#reveal();
    else if (this.#phase === 'reveal' && present.every((p) => p.ready)) this.#advance();
  }

  get #remaining(): number {
    return Math.max(0, this.#deadline - Date.now());
  }

  #setTimer(ms: number | null): void {
    clearTimeout(this.#timer);
    if (ms === null) return;
    this.#deadline = Date.now() + ms;
    this.#timer = setTimeout(() => {
      if (this.#phase === 'question') this.#reveal();
      else this.#advance();
    }, ms);
    this.#timer.unref();
  }
}
