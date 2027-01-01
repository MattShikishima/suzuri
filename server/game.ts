import { randomUUID } from 'node:crypto';
import {
  type AskedQuestion,
  EXTRA_SECONDS,
  fits,
  type FlatStroke,
  type GameView,
  type Hint,
  missedBy,
  type Model,
  MOST_HINTS,
  type Phase,
  type PlayerView,
  type Prompt,
  sameSettings,
  type Settings,
  type Writing,
} from '../shared/protocol.ts';
import { compact } from './compact.ts';
import type { Grade } from './grade.ts';
import { shuffled, type Deck, type Question } from './questions.ts';
import type { Reading } from './reader.ts';

/** Time left for everyone else once somebody has the answer. */
export const AFTER_FIRST = 15_000;
/** How long to wait, once the time is up, for writing that nobody had submitted yet. */
export const GRACE = 3000;
/** How long the answer stays up, unless everyone presses Next. */
export const REVEAL = 20_000;
/** The same for someone who plays alone, and so keeps nobody waiting. */
export const REVEAL_ALONE = 10 * 60_000;
/** A game ends after this many questions in a row that nobody tried. */
export const IDLE_LIMIT = 3;
/** A game ends once everyone has been gone for this long. */
export const EMPTY_LIMIT = 30_000;

export interface Summary {
  settings: Settings;
  /** Highest score first. */
  standings: { id: string; name: string; score: number }[];
  /** `hinted` lists everyone who had a hint, whether they solved it or not. */
  questions: { question: Question; solvedBy: string[]; hinted: string[] }[];
}

/**
 * What a player made of a question: `retried` means right in the end, `appealed` refused but
 * right after all, `wrong` also that hints were not enough, and `blank` that they did nothing.
 */
export type Outcome = 'right' | 'retried' | 'appealed' | 'wrong' | 'gave up' | 'blank';

/** How one player did on one question. */
export interface Answer {
  player: string;
  /** Different for every quiz. */
  quiz: string;
  /** That of the question, which no other in the same quiz has. */
  number: number;
  /** How many people have tried a question of this quiz so far. */
  players: number;
  /** `again` in a round of misses, whose answers were on show just before. */
  kind: 'quiz' | 'again';
  deck: string;
  question: Question;
  outcome: Outcome;
  /** How often they submitted something. */
  tries: number;
  hints: number;
  /** From when the question appeared until they last submitted something, took a hint or gave up, in ms. */
  time: number | null;
  /**
   * The writing as it came, if it was refused but got the point after all. Not after a hint, as
   * that could have been the reason for refusing it.
   */
  boxes?: FlatStroke[][];
}

/** A question that is over. */
interface Asked extends Pick<AskedQuestion, 'number' | 'prompt' | 'players' | 'solvedBy' | 'hinted'> {
  /** The name of its deck. */
  deck: string;
  question: Question;
  writing: Writing[];
}

export interface GameOptions {
  /** The decks that questions come from: several for a mix. */
  decks: (name: string) => readonly Pick<Deck, 'name' | 'questions'>[];
  /** Looked up when a game starts, so they can change in between. */
  settings: () => Settings;
  /** `shown` holds the strokes of a hint for each box that must not just copy them. */
  grade: (boxes: FlatStroke[][], readings: Reading[], question: Question, shown: FlatStroke[][]) => Grade;
  strokes: (kanji: string) => FlatStroke[];
  onChange: () => void;
  /** Nobody can write any more. Submit what they have within GRACE, then call finish(). */
  onTimeUp: (number: number) => void;
  /** A question ended. Called just before onChange. */
  onReveal: (writing: Writing[]) => void;
  /**
   * How everyone did on a question that is over, without those who have only watched so far.
   * Called again for a refused answer that gets the point after all.
   */
  onAnswers: (answers: Answer[]) => void;
  onOver: (summary: Summary) => void;
  /** Everyone has been gone for EMPTY_LIMIT. */
  onEmpty: () => void;
}

/** A third of the strokes for each hint, rounded up, but never all of them, unless there is only one. */
function partOf(strokes: FlatStroke[], hints: number): FlatStroke[] {
  const third = Math.ceil((strokes.length * hints) / (MOST_HINTS + 1));
  return strokes.slice(0, Math.max(1, Math.min(third, strokes.length - 1)));
}

/** One channel's quiz. Everyone in it answers the same question. */
export class Game {
  readonly #options: GameOptions;
  #settings: Settings;
  #phase: Phase = 'lobby';
  #players = new Map<string, PlayerView>();
  /** What is still to come from each deck. */
  readonly #queues = new Map<string, Deck['questions']>();
  /** The decks of a mix that have yet to have their turn. */
  #turns: Pick<Deck, 'name' | 'questions'>[] = [];
  /** What is still to come if this quiz asks the misses of the last one. */
  #misses: Pick<Asked, 'deck' | 'question'>[] = [];
  #quiz = '';
  #question: Question | null = null;
  /** The deck of that question. */
  #deck = '';
  #number = 0;
  #asked: Asked[] = [];
  /** When the current question appeared. */
  #askedAt = 0;
  /** Everyone who has tried it, how often they submitted something, and how long after it appeared they last did anything. */
  #tried = new Map<string, Pick<Answer, 'tries' | 'time'>>();
  /** How many questions in a row nobody tried. */
  #idle = 0;
  /** Everyone who has tried a question in this game. */
  #active = new Set<string>();
  /** Whoever pressed Start. */
  #starter: string | null = null;
  /** What each player last submitted for the current question, as it came. */
  #writing = new Map<string, Omit<Writing, 'id'>>();
  /** The time is up, but some writing may still be on its way. */
  #closing = false;
  /** Whether the answer is up for as long as it is for someone alone. */
  #noHurry = false;
  #deadline = 0;
  #timer: NodeJS.Timeout | undefined;
  #emptyTimer: NodeJS.Timeout | undefined;

  constructor(options: GameOptions) {
    this.#options = options;
    this.#settings = options.settings();
  }

  get playing(): boolean {
    return this.#phase === 'question' || this.#phase === 'reveal';
  }

  get #present(): PlayerView[] {
    return [...this.#players.values()].filter((player) => player.connected);
  }

  /** Everyone's writing, or null while it would give the answer away. */
  get writing(): Writing[] | null {
    return this.#phase === 'reveal' ? this.#asked.at(-1)!.writing : null;
  }

  join(id: string, name: string): void {
    clearTimeout(this.#emptyTimer);
    const player = this.#players.get(id);
    if (player) Object.assign(player, { name, connected: true });
    else {
      this.#players.set(id, {
        id,
        name,
        score: 0,
        status: 'writing',
        hints: 0,
        ready: false,
        appealing: false,
        appealed: false,
        connected: true,
      });
    }
    this.#timeReveal();
    this.#options.onChange();
  }

  leave(id: string): void {
    const player = this.#players.get(id);
    if (!player) return;
    // Keep scores until the next game, in case the player's connection comes back.
    if (this.#phase === 'lobby') this.#players.delete(id);
    else Object.assign(player, { connected: false, appealing: false });

    if (this.#present.length) {
      this.#timeReveal();
      this.#moveOnIfEveryoneIsDone();
    } else {
      clearTimeout(this.#emptyTimer);
      this.#emptyTimer = setTimeout(() => {
        this.end();
        this.#options.onEmpty();
      }, EMPTY_LIMIT);
      this.#emptyTimer.unref();
    }
    this.#options.onChange();
  }

  /**
   * `by` has chosen new settings. They end a quiz that `by` is in, or that only people
   * who have left took part in. Otherwise it goes on, and this returns its settings.
   */
  settingsChosen(by: string): Settings | null {
    if (this.playing && !sameSettings(this.#settings, this.#options.settings())) {
      // Whoever pressed Start may well be writing, but not through more than one question.
      const starter = this.#asked.length ? null : this.#starter;
      const active = this.#present.some(({ id }) => this.#active.has(id) || id === starter);
      if (active && !this.#players.get(by)?.connected) {
        this.#options.onChange();
        return this.#settings;
      }
      this.end();
      if (!active) {
        this.#phase = 'lobby';
        for (const { id, connected } of this.#players.values()) if (!connected) this.#players.delete(id);
      }
    }
    this.#options.onChange();
    return null;
  }

  start(by: string | null = null): void {
    if (!this.playing) this.#begin(this.#options.settings(), by);
  }

  /** Start with the questions that `by` missed in the last quiz, if there are any. */
  startMisses(by: string): void {
    const missed = this.#phase === 'over' ? missedBy(by, this.#asked) : [];
    if (!missed.length) return;
    this.#misses = shuffled(missed);
    this.#begin({ ...this.#options.settings(), deck: this.#settings.deck, misses: missed.length }, by);
  }

  #begin(settings: Settings, by: string | null): void {
    this.#settings = settings;
    this.#quiz = randomUUID();
    this.#turns = [];
    this.#idle = 0;
    this.#asked = [];
    this.#active.clear();
    this.#starter = by;
    for (const player of this.#players.values()) {
      if (player.connected) player.score = 0;
      else this.#players.delete(player.id);
    }
    this.#ask();
  }

  /** Stop now and report the scores. Does nothing between games. */
  end(): void {
    if (!this.playing) return;
    this.#setTimer(null);
    this.#closing = false;
    if (this.#phase === 'question' && this.#tried.size) this.#record();
    this.#phase = 'over';
    for (const player of this.#players.values()) player.appealing = false;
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
    this.#try(id, 1);
    const grade = this.#options.grade(boxes, readings, this.#question!, this.#copyable(id, boxes));
    // Someone who was writing it again when the time ran out may still ask for the point for the whole word.
    const { answers } = this.#question!;
    const unfinished = this.#closing && !fits(boxes, answers) && fits(this.#writing.get(id)?.boxes ?? [], answers);
    const { answer, ...read } = grade;
    if (!unfinished) this.#writing.set(id, { boxes, ...read });
    if (answer) {
      const first = ![...this.#players.values()].some((other) => other.status === 'correct');
      player.status = 'correct';
      player.score++;
      if (first && this.#remaining > AFTER_FIRST) this.#setTimer(AFTER_FIRST);
      this.#moveOnIfEveryoneIsDone();
      this.#options.onChange();
    }
    return grade;
  }

  /** Whether this is just what the player submitted last. */
  isGraded(id: string, boxes: FlatStroke[][]): boolean {
    return JSON.stringify(this.#writing.get(id)?.boxes) === JSON.stringify(boxes);
  }

  /** Everything that players had written when the time ran out is graded. */
  finish(number: number): void {
    if (this.#closing && number === this.#number) this.#reveal();
  }

  /** Show this player more of the answer. Returns null if they can't have another hint. */
  hint(id: string, number: number): Hint | null {
    const player = this.#writer(id, number);
    if (!player || this.#closing || player.hints === MOST_HINTS) return null;
    this.#try(id);
    player.hints++;
    this.#options.onChange();
    return this.hintOf(id);
  }

  /** What this player's hints show, or null if they have none or are done writing. */
  hintOf(id: string): Hint | null {
    const player = this.#writer(id, this.#number);
    if (!player?.hints) return null;
    const boxes = [...this.#question!.answers[0]!].map((kanji) => partOf(this.#options.strokes(kanji), player.hints));
    return { number: this.#number, boxes };
  }

  giveUp(id: string, number: number): void {
    const player = this.#writer(id, number);
    if (!player) return;
    this.#try(id);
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

  /** Ask for the point after a refused answer. Somebody else has to agree. */
  appeal(id: string, number: number): void {
    const player = this.#players.get(id);
    if (!player?.connected || this.#phase !== 'reveal' || number !== this.#number) return;
    if (player.status === 'correct' || player.appealed) return;
    if (!fits(this.#writing.get(id)?.boxes ?? [], this.#question!.answers)) return;
    player.appealing = true;
    player.appealed = true;
    this.#moveOnIfEveryoneIsDone();
    this.#options.onChange();
  }

  /** Let `player` have the point they asked for. */
  agree(id: string, number: number, player: string): void {
    const asking = this.#players.get(player);
    if (!asking?.appealing || number !== this.#number) return;
    if (id === player || !this.#players.get(id)?.connected) return;
    this.#grant(asking);
    this.#moveOnIfEveryoneIsDone();
    this.#options.onChange();
  }

  view(): GameView {
    const question = this.playing ? this.#question : null;
    const chosen = this.#options.settings();
    return {
      phase: this.#phase,
      settings: this.settings,
      next: this.playing && !sameSettings(this.#settings, chosen) ? chosen : null,
      number: this.#number,
      place: this.#asked.length + Number(this.#phase === 'question'),
      remaining: this.playing && !(this.#phase === 'reveal' && this.#noHurry) ? this.#remaining : null,
      prompt: question && this.#prompt(question),
      answer:
        question && this.#phase === 'reveal'
          ? { answers: question.answers, meaning: question.meaning, models: this.#models(question) }
          : null,
      players: [...this.#players.values()].sort((a, b) => b.score - a.score),
    };
  }

  /** Every question of the quiz that has just ended, or null if there is none. */
  get review(): AskedQuestion[] | null {
    if (this.#phase !== 'over' || !this.#asked.length) return null;
    return this.#asked.map(({ number, prompt, question: { answers, meaning }, players, solvedBy, hinted }) => ({
      number,
      prompt,
      answers,
      meaning,
      players,
      solvedBy,
      hinted,
    }));
  }

  /** What everyone wrote for a question of the quiz that has just ended. */
  drawings(number: number): { models: Model[]; writing: Writing[] } | null {
    const asked = this.#phase === 'over' && this.#asked.find((asked) => asked.number === number);
    return asked ? { models: this.#models(asked.question), writing: asked.writing } : null;
  }

  /** Those of the quiz that is being played, or else those chosen for the next one. */
  get settings(): Settings {
    return this.playing ? this.#settings : this.#options.settings();
  }

  get number(): number {
    return this.#number;
  }

  /** The time is up, and what was written so far is still being collected. */
  get closing(): boolean {
    return this.#closing;
  }

  get empty(): boolean {
    return !this.#present.length;
  }

  #try(id: string, submitted = 0): void {
    const tries = (this.#tried.get(id)?.tries ?? 0) + submitted;
    this.#tried.set(id, { tries, time: Date.now() - this.#askedAt });
    this.#active.add(id);
  }

  /** The player, if they can still answer question `number`. */
  #writer(id: string, number: number): PlayerView | null {
    const player = this.#players.get(id);
    const open = this.#phase === 'question' && number === this.#number;
    return open && player?.status === 'writing' ? player : null;
  }

  /**
   * What hints showed this player, for each box with fewer strokes than the kanji
   * has. With all of them it is no copy, though the last dots of 代 hardly show in
   * its shape.
   */
  #copyable(id: string, boxes: FlatStroke[][]): FlatStroke[][] {
    const kanji = [...this.#question!.answers[0]!];
    return (this.hintOf(id)?.boxes ?? []).map((shown, i) =>
      (boxes[i]?.length ?? 0) < this.#options.strokes(kanji[i]!).length ? shown : [],
    );
  }

  #prompt({ before, reading, after, choices }: Question): Prompt {
    return { before, reading, after, choices, deck: this.#deck === this.#settings.deck ? undefined : this.#deck };
  }

  #models({ answers }: Question): Model[] {
    return [...answers[0]!].map((kanji) => ({ kanji, strokes: this.#options.strokes(kanji) }));
  }

  #pick(): Pick<Asked, 'deck' | 'question'> {
    if (this.#settings.misses) return this.#misses.pop()!;
    if (!this.#turns.length) this.#turns = shuffled(this.#options.decks(this.#settings.deck));
    const { name, questions } = this.#turns.pop()!;
    // Every question comes up once before any repeats, also over several quizzes.
    if (!this.#queues.get(name)?.length) this.#queues.set(name, shuffled(questions));
    const ways = [this.#queues.get(name)!.pop()!].flat();
    return { deck: name, question: ways[Math.floor(Math.random() * ways.length)]! };
  }

  #ask(): void {
    const { deck, question } = this.#pick();
    this.#deck = deck;
    this.#question = question;
    this.#number++;
    this.#tried.clear();
    this.#writing.clear();
    for (const player of this.#players.values()) {
      player.status = 'writing';
      player.hints = 0;
      player.ready = false;
      player.appealing = false;
      player.appealed = false;
    }
    this.#phase = 'question';
    this.#askedAt = Date.now();
    const extraKanji = [...this.#question.answers[0]!].length - 1;
    this.#setTimer((this.#settings.seconds + extraKanji * EXTRA_SECONDS) * 1000);
    this.#options.onChange();
  }

  #close(): void {
    this.#closing = true;
    this.#setTimer(GRACE);
    this.#options.onTimeUp(this.#number);
  }

  #reveal(): void {
    this.#phase = 'reveal';
    this.#closing = false;
    this.#idle = this.#tried.size ? 0 : this.#idle + 1;
    this.#record();
    this.#noHurry = false;
    this.#setTimer(REVEAL);
    this.#timeReveal();
    this.#options.onReveal(this.writing!);
    this.#options.onChange();
  }

  /** Someone alone can take their time over the answer, until somebody else comes. */
  #timeReveal(): void {
    const alone = this.#present.length === 1;
    if (this.#phase !== 'reveal' || alone === this.#noHurry) return;
    this.#noHurry = alone;
    this.#setTimer(alone ? REVEAL_ALONE : REVEAL);
  }

  /** Add the current question to the results. */
  #record(): void {
    const all = [...this.#players.values()];
    const ids = (players: PlayerView[]) => players.map(({ id }) => id);
    // Someone who left may still have tried.
    const players = all.filter(({ id, connected }) => connected || this.#tried.has(id));
    // If the quiz was ended early, those who were still writing had no fair chance.
    const cutShort = this.#phase === 'question';
    const answers = players
      .filter(({ id, status }) => (cutShort ? status !== 'writing' : this.#active.has(id)))
      .map((player) => this.#answer(player));
    this.#asked.push({
      number: this.#number,
      deck: this.#deck,
      question: this.#question!,
      prompt: this.#prompt(this.#question!),
      players: ids(players),
      solvedBy: ids(all.filter(({ status }) => status === 'correct')),
      hinted: ids(all.filter(({ hints }) => hints)),
      writing: [...this.#writing].map(([id, { boxes, ...rest }]) => ({ id, boxes: compact(boxes), ...rest })),
    });
    if (answers.length) this.#options.onAnswers(answers);
  }

  /** How this player did on the current question. */
  #answer({ id, status, hints }: PlayerView): Answer {
    const { tries, time } = this.#tried.get(id) ?? { tries: 0, time: null };
    let outcome: Outcome = time === null ? 'blank' : 'wrong';
    if (status === 'correct') outcome = tries > 1 ? 'retried' : 'right';
    else if (status === 'gave up') outcome = 'gave up';
    return {
      player: id,
      quiz: this.#quiz,
      number: this.#number,
      players: this.#active.size,
      kind: this.#settings.misses ? 'again' : 'quiz',
      deck: this.#deck,
      question: this.#question!,
      outcome,
      tries,
      hints,
      time,
    };
  }

  #grant(player: PlayerView): void {
    player.status = 'correct';
    player.appealing = false;
    player.score++;
    this.#asked.at(-1)!.solvedBy.push(player.id);
    const boxes = player.hints ? undefined : this.#writing.get(player.id)!.boxes;
    this.#options.onAnswers([{ ...this.#answer(player), outcome: 'appealed', boxes }]);
  }

  #advance(): void {
    const best = Math.max(0, ...[...this.#players.values()].map((player) => player.score));
    const isWon = this.#settings.misses ? !this.#misses.length : best >= this.#settings.points;
    if (isWon || this.#idle >= IDLE_LIMIT) this.end();
    else this.#ask();
  }

  #moveOnIfEveryoneIsDone(): void {
    const present = this.#present;
    if (!present.length) return;
    // Nobody else is there to agree.
    if (present.length === 1 && present[0]!.appealing) this.#grant(present[0]!);
    if (this.#phase === 'question' && present.every((p) => p.status !== 'writing')) this.#reveal();
    else if (this.#phase === 'reveal' && present.every((p) => p.ready && !p.appealing)) this.#advance();
  }

  get #remaining(): number {
    return this.#closing ? 0 : Math.max(0, this.#deadline - Date.now());
  }

  #setTimer(ms: number | null): void {
    clearTimeout(this.#timer);
    if (ms === null) return;
    this.#deadline = Date.now() + ms;
    this.#timer = setTimeout(() => {
      // After so long, someone alone has gone away.
      if (this.#phase === 'reveal' && this.#noHurry) this.end();
      else if (this.#phase === 'reveal') this.#advance();
      else if (this.#closing) this.#reveal();
      else this.#close();
    }, ms);
    this.#timer.unref();
  }
}
