// Messages between the canvas page and the server.

export interface Settings {
  /** The name of the deck or mix the questions come from. */
  deck: string;
  /** The first player to reach this many points wins. */
  points: number;
  /** Time to write one kanji. Longer answers get EXTRA_SECONDS more for each further kanji. */
  seconds: number;
  /** Instead of playing for points, ask this many questions that somebody missed in the last quiz. */
  misses?: number;
}

export const MOST_TO_WIN = 50;
export const LEAST_SECONDS = 15;
export const MOST_SECONDS = 300;

/** The longest word that anybody can write. */
export const MOST_BOXES = 5;
export const EXTRA_SECONDS = 10;
/** How often a player can press Hint for one question. */
export const MOST_HINTS = 2;

export function sameSettings(a: Settings, b: Settings): boolean {
  return a.deck === b.deck && a.points === b.points && a.seconds === b.seconds && a.misses === b.misses;
}

/** How a quiz ends. */
export function describeGoal({ points, misses }: Settings): string {
  return misses ? `${misses} missed question${misses > 1 ? 's' : ''} again` : `first to ${points}`;
}

export function describeRules(settings: Settings): string {
  const { deck, seconds } = settings;
  return `${deck}, ${describeGoal(settings)}, ${seconds} seconds a question plus ${EXTRA_SECONDS} for each extra kanji`;
}

/** One stroke as [x, y, x, y, …]. */
export type FlatStroke = number[];

export type Phase = 'lobby' | 'question' | 'reveal' | 'over';

export interface PlayerView {
  id: string;
  name: string;
  score: number;
  status: 'writing' | 'correct' | 'gave up';
  /** How many hints they have had for this question. */
  hints: number;
  /** Wants to move on from the answer. */
  ready: boolean;
  /** Says that their refused answer was right, and waits for someone to agree. */
  appealing: boolean;
  /** Has already asked for the point of this question. Nobody can ask twice. */
  appealed: boolean;
  connected: boolean;
}

export interface Prompt {
  before: string;
  reading: string;
  after: string;
  choices?: string;
  /** The deck it comes from, if the quiz is a mix. */
  deck?: string;
}

/** How an answer is usually written. */
export interface Model {
  kanji: string;
  strokes: FlatStroke[];
}

export interface GameView {
  phase: Phase;
  /** Those of the quiz that is being played, or else what was chosen for the next one. */
  settings: Settings;
  /** What /kakitori has chosen for the quiz after this one, if that is something else. */
  next: Settings | null;
  /** Counts up from 1, also from one game to the next, so no two questions share it. */
  number: number;
  /** How many questions this quiz has had, including the open one. */
  place: number;
  /** Milliseconds until the phase ends by itself, or null if there is no hurry. */
  remaining: number | null;
  prompt: Prompt | null;
  /** Only sent once the question is over. */
  answer: { answers: string[]; meaning: string; models: Model[] } | null;
  players: PlayerView[];
}

/** What a player last submitted, from 0 to 1 across each box. */
export interface Writing {
  id: string;
  boxes: FlatStroke[][];
  /** One character for each box, as in a grade. */
  readAs: string;
  /** For each box of a right answer, the strokes of the kanji in `readAs` that seem to be missing, counted from 0. */
  missing?: number[][];
}

/** A question of the quiz that has just ended. */
export interface AskedQuestion {
  number: number;
  prompt: Prompt;
  answers: string[];
  meaning: string;
  /** Everyone who was there for it. */
  players: string[];
  solvedBy: string[];
  hinted: string[];
}

/** The questions that this player could have solved, but didn't. */
export function missedBy<T extends Pick<AskedQuestion, 'players' | 'solvedBy'>>(id: string, questions: readonly T[]): T[] {
  return questions.filter(({ players, solvedBy }) => players.includes(id) && !solvedBy.includes(id));
}

/** The strokes that one player may see during question `number`, kanji by kanji, in the units of KanjiVG. */
export interface Hint {
  number: number;
  boxes: FlatStroke[][];
}

/** Whether writing has as many boxes as one of the answers has kanji. */
export function fits(boxes: FlatStroke[][], answers: string[]): boolean {
  return answers.some((answer) => [...answer].length === boxes.length);
}

export type ToServer =
  | { type: 'join'; code: string; instanceId: string }
  | { type: 'guest'; name: string }
  | { type: 'resume'; session: string }
  /** Change what the next quiz is about, for everyone. Only between quizzes. */
  | { type: 'choose'; settings: Settings }
  | { type: 'start' }
  /** Start a quiz with the questions that this player missed in the last one. */
  | { type: 'misses' }
  /** Look at the drawings of a question of the last quiz. */
  | { type: 'look'; number: number }
  | { type: 'end' }
  | { type: 'submit'; number: number; boxes: FlatStroke[][] }
  /** The reply to `time up`: writing that was not submitted yet, or no boxes if there is none. */
  | { type: 'last'; number: number; boxes: FlatStroke[][] }
  | { type: 'hint'; number: number }
  | { type: 'give up'; number: number }
  | { type: 'ready'; number: number }
  | { type: 'appeal'; number: number }
  /** Let `player` have the point they asked for. */
  | { type: 'agree'; number: number; player: string };

export type ToClient =
  /** `decks` has the decks and mixes to choose from. */
  | { type: 'welcome'; session: string; you: string; decks: readonly string[] }
  | { type: 'rejected'; message: string }
  /** `readAs` has one character for each box that was sent, ？ if it can't be read. */
  | { type: 'graded'; number: number; answer: string | null; readAs: string }
  /** Nobody can write any more. The answer follows once everyone has sent their `last`. */
  | { type: 'time up'; number: number }
  | ({ type: 'hint' } & Hint)
  /** Everyone's writing. Sent once when a question ends, just before the game itself. */
  | { type: 'writing'; writing: Writing[] }
  /** Every question of a quiz. Sent once when it ends, just before the game itself. */
  | { type: 'review'; questions: AskedQuestion[] }
  /** The reply to `look`. */
  | { type: 'drawings'; number: number; models: Model[]; writing: Writing[] }
  | { type: 'game'; game: GameView };
