import type { FlatStroke } from '../shared/protocol.ts';
import type { Reading } from './reader.ts';
import { distance, shape, type Line } from './recognise.ts';

/** kanji.json: strokes in a 109 by 109 square. */
export interface KanjiFile {
  source: string;
  kanji: Record<string, FlatStroke[]>;
}

export interface Grade {
  /** The accepted answer that was written, or null if none was. */
  answer: string | null;
  /** What the writing looks most like, with ？ for anything unreadable. */
  readAs: string;
}

/** How far the network's score for an answer may be below its score for the best kanji. */
const SCORE_MARGIN = 3;
/** Below this score it is guessing, as it does for scribbles. Real writing scores about 15. */
const LEAST_SCORE = 5;
/** An answer's shape may be this far from the writing. Real writing is within about 0.2. */
const FARTHEST = 0.3;
/** An answer's shape may be this many times further away than the shape of the network's choice. */
const LENIENCY = 1.3;

/** The same for kanji the network doesn't know, where the shape has to decide alone. */
const LENIENCY_ALONE = 1.15;
/** Shapes to compare with then: this many of the network's choices, and all it doesn't know. */
const RIVALS = 50;

/** Beyond this, naming a lookalike would be a wild guess. Neat writing scores about 0.1. */
const UNRECOGNISABLE = 0.25;

/** variants.json: pairs of kanji that are the 旧字体 or 異体字 of each other. */
export interface VariantsFile {
  source: string;
  pairs: string;
}

type Known = ReadonlyMap<string, Float32Array>;
type Variants = ReadonlyMap<string, readonly string[]>;

export function prepare(file: KanjiFile): Map<string, Float32Array> {
  return new Map(
    Object.entries(file.kanji).map(([kanji, strokes]) => [kanji, shape(strokes.map(toLine))]),
  );
}

export function prepareVariants(file: VariantsFile): Map<string, string[]> {
  const variants = new Map<string, string[]>();
  for (const pair of file.pairs.split(' ')) {
    const [a, b] = [...pair] as [string, string];
    variants.set(a, [...(variants.get(a) ?? []), b]);
    variants.set(b, [...(variants.get(b) ?? []), a]);
  }
  return variants;
}

export function toLine(flat: FlatStroke): Line {
  return Array.from({ length: flat.length / 2 }, (_, i) => [flat[i * 2]!, flat[i * 2 + 1]!] as const);
}

/**
 * Grade one word, given the strokes in each box and what the network makes of
 * them. Stroke order, count and direction are ignored, and any of the `variants`
 * of a kanji will do.
 *
 * With a `mistake`, the exact form matters: variants don't count, and neither
 * does writing that is closer to the mistake.
 */
export function grade(
  boxes: readonly (readonly Line[])[],
  readings: readonly Reading[],
  answers: readonly string[],
  known: Known,
  { mistake = '', variants = new Map() }: { mistake?: string; variants?: Variants } = {},
): Grade {
  const mistakes = [...mistake];
  const allowed: Variants = mistake ? new Map() : variants;
  const possible = answers
    .map((answer) => ({ answer, spellings: spellings(answer, allowed) }))
    .filter((a) => a.spellings.length === boxes.length);
  const read = boxes.map((lines, i) =>
    readKanji(lines, readings[i]!, [...new Set(possible.flatMap((a) => a.spellings[i]!))], known, mistakes[i]),
  );
  const written = possible.find((a) =>
    a.spellings.every((ways, i) => ways.some((kanji) => read[i]!.accepted.has(kanji))),
  );
  return {
    answer: written?.answer ?? null,
    readAs: read.map(({ looksLike }) => looksLike ?? '？').join(''),
  };
}

/** The ways to write each kanji. A repeat of the one before it can also be 々. */
function spellings(answer: string, variants: Variants): string[][] {
  return [...answer].map((kanji, i, all) => [
    kanji,
    ...(variants.get(kanji) ?? []),
    ...(kanji === all[i - 1] ? ['々'] : []),
  ]);
}

/** Find which of the `expected` kanji a box could be, and what to call it if none. */
function readKanji(
  lines: readonly Line[],
  reading: Reading,
  expected: readonly string[],
  known: Known,
  mistake?: string,
): { accepted: Set<string>; looksLike: string | null } {
  const drawn = shape(lines);
  if (!drawn.length) return { accepted: new Set(), looksLike: null };
  const gap = (kanji: string) => {
    const model = known.get(kanji);
    return model ? distance(drawn, model, Infinity) : Infinity;
  };

  /** Whether the network knows a kanji, and the mistake it must not be. */
  const isRead = (kanji: string) =>
    reading.score(kanji) !== undefined && (!mistake || reading.score(mistake) !== undefined);
  const least = Math.max(
    LEAST_SCORE,
    reading.score(reading.best)! - SCORE_MARGIN,
    (mistake && reading.score(mistake)) || -Infinity,
  );
  const farthest = Math.min(FARTHEST, gap(reading.best) * LENIENCY);
  const accepted = expected.filter(
    (kanji) => isRead(kanji) && reading.score(kanji)! >= least && gap(kanji) <= farthest,
  );

  let looksLike = reading.best;
  const unread = expected.filter((kanji) => !isRead(kanji));
  if (unread.length) {
    const unknown = [...known.keys()].filter((kanji) => reading.score(kanji) === undefined);
    const rivals = [...expected, ...reading.closest(RIVALS), ...unknown, ...(mistake ? [mistake] : [])];
    const gaps = new Map(rivals.map((kanji) => [kanji, gap(kanji)]));
    const [closest, best] = [...gaps].reduce((a, b) => (b[1] < a[1] ? b : a));
    const most = Math.min(best * LENIENCY_ALONE, mistake ? gaps.get(mistake)! : Infinity);
    if (best <= UNRECOGNISABLE) accepted.push(...unread.filter((kanji) => gaps.get(kanji)! <= most));
    looksLike = closest;
  }
  if (accepted.length) {
    return { accepted: new Set(accepted), looksLike: accepted.reduce((a, b) => (gap(b) < gap(a) ? b : a)) };
  }
  // Naming the right kanji while refusing it would only confuse.
  const unclear = gap(looksLike) > UNRECOGNISABLE || expected.includes(looksLike);
  return { accepted: new Set(), looksLike: unclear ? null : looksLike };
}
