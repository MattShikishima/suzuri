export interface Question {
  before: string;
  /** The part to write in kanji, given in katakana. */
  reading: string;
  after: string;
  /** The deck's answer first, then any alternatives. */
  answers: string[];
  meaning: string;
}

/** One file in data/decks. */
export interface Deck {
  name: string;
  questions: Question[];
}

/** Shuffle a copy, so every question comes up once before any repeats. */
export function shuffled<T>(items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}
