export interface Question {
  /** Stays the same when the deck is imported again: the Anki note's ID, with /1 or /2 for one of two ways to ask it. */
  id?: string;
  before: string;
  /** The part to write in kanji: its reading, or ◯◯ if there are choices. */
  reading: string;
  after: string;
  /** Readings to choose from, sometimes with a hint on a second line, or a note that rules out other words. */
  choices?: string;
  /** The deck's answer first, then any alternatives. */
  answers: string[];
  /** Easily mistaken for the answer, but wrong, such as the 新字体 of a 旧字体. */
  mistake?: string;
  meaning: string;
}

/** One file in data/decks. */
export interface Deck {
  name: string;
  /** The (first) Anki deck it came from, which decides its place in /kakitori. */
  source: string;
  /** A list holds different ways to ask the same thing. One is picked each time. */
  questions: (Question | Question[])[];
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
