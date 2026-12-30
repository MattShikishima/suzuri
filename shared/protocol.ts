// Messages between the canvas page and the server.

export interface Settings {
  /** The name of the deck the questions come from. */
  deck: string;
  /** The first player to reach this many points wins. */
  points: number;
  /** Time to write one kanji. Longer answers get EXTRA_SECONDS more for each further kanji. */
  seconds: number;
}

/** The longest word that anybody can write. */
export const MOST_BOXES = 5;
export const EXTRA_SECONDS = 10;
/** How often a player can press Hint for one question. */
export const MOST_HINTS = 2;

export function sameSettings(a: Settings, b: Settings): boolean {
  return a.deck === b.deck && a.points === b.points && a.seconds === b.seconds;
}

export function describeRules({ deck, points, seconds }: Settings): string {
  return `${deck}, first to ${points}, ${seconds} seconds a question plus ${EXTRA_SECONDS} for each extra kanji`;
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

export interface GameView {
  phase: Phase;
  settings: Settings;
  /** What /kakitori has chosen for the quiz after this one, if that is something else. */
  next: Settings | null;
  /** Counts up from 1, also from one game to the next, so no two questions share it. */
  number: number;
  /** Milliseconds until the phase ends by itself, or null if there is no hurry. */
  remaining: number | null;
  prompt: { before: string; reading: string; after: string; choices?: string } | null;
  /** Only sent once the question is over. */
  answer: { answers: string[]; meaning: string; models: { kanji: string; strokes: FlatStroke[] }[] } | null;
  players: PlayerView[];
}

/** What a player last submitted, from 0 to 1 across each box. */
export interface Writing {
  id: string;
  boxes: FlatStroke[][];
  /** One character for each box, as in a grade. */
  readAs: string;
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
  | { type: 'start' }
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
  | { type: 'welcome'; session: string; you: string }
  | { type: 'rejected'; message: string }
  /** `readAs` has one character for each box that was sent, ？ if it can't be read. */
  | { type: 'graded'; number: number; answer: string | null; readAs: string }
  /** Nobody can write any more. The answer follows once everyone has sent their `last`. */
  | { type: 'time up'; number: number }
  | ({ type: 'hint' } & Hint)
  /** Everyone's writing. Sent once when a question ends, just before the game itself. */
  | { type: 'writing'; writing: Writing[] }
  | { type: 'game'; game: GameView };
