import type { Deck } from './questions.ts';

/**
 * Decks that make one quiz together. Each is asked equally often, however many
 * questions it has. The first two follow the handwritten part of the 漢検.
 */
const MIXES: Record<string, string[]> = {
  '1級 mix': ['書き取り 準1・1級', '国字', '四字熟語 1級', '対類', '故事成語・諺'],
  '準1級 mix': ['書き取り 準1・1級', '四字熟語 準1級', '対類', '故事成語・諺'],
  '2級 mix': ['書き取り 2級', '四字熟語 2級'],
  '準2級 mix': ['書き取り 準2級', '四字熟語 準2級'],
  '3級 mix': ['書き取り 3級', '四字熟語 3級'],
  '4級 mix': ['書き取り 4級', '四字熟語 4級'],
  '7〜5級 mix': ['書き取り 7〜5級', '四字熟語 5級'],
};

/** The mixes that at least two of these decks are in, with their decks. */
export function mixesOf(decks: readonly Deck[]): Map<string, Deck[]> {
  const mixes = Object.entries(MIXES).map(([name, parts]) => {
    return [name, decks.filter((deck) => parts.includes(deck.name))] as const;
  });
  return new Map(mixes.filter(([, parts]) => parts.length > 1));
}
