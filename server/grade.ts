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
/** How many times further away an answer's shape may be than the closest other likely kanji's. */
const LENIENCY = 1.3;
/** The same for kanji the network doesn't know, and so can't call likely or not. */
const LENIENCY_UNKNOWN = 1.5;

/** When the shape has to decide alone, it may be this many times further away than the closest one. */
const LENIENCY_ALONE = 1.15;
/** How many of the network's guesses to compare shapes with. */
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

export function toLines(boxes: readonly (readonly FlatStroke[])[]): Line[][] {
  return boxes.map((strokes) => strokes.map(toLine));
}

/**
 * Grade one word, given the strokes in each box and what the network makes of
 * them. Stroke order, count and direction are ignored, and any of the `variants`
 * of a kanji will do.
 *
 * With a `mistake`, the exact form matters: variants don't count, and neither
 * does writing that is closer to the mistake.
 *
 * `shown` holds the strokes of a hint for each box, or none. Copying them is not enough.
 */
export function grade(
  boxes: readonly (readonly Line[])[],
  readings: readonly Reading[],
  answers: readonly string[],
  known: Known,
  {
    mistake = '',
    variants = new Map(),
    shown = [],
  }: { mistake?: string; variants?: Variants; shown?: readonly (readonly Line[])[] } = {},
): Grade {
  const mistakes = [...mistake];
  const allowed: Variants = mistake ? new Map() : variants;
  const possible = answers
    .map((answer) => ({ answer, spellings: spellings(answer, allowed) }))
    .filter((a) => a.spellings.length === boxes.length);
  const read = boxes.map((lines, i) =>
    readKanji(
      lines,
      readings[i]!,
      [...new Set(possible.flatMap((a) => a.spellings[i]!))],
      known,
      mistakes[i],
      shown[i],
    ),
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
  shown: readonly Line[] = [],
): { accepted: Set<string>; looksLike: string | null } {
  const drawn = shape(lines);
  if (!drawn.length) return { accepted: new Set(), looksLike: null };
  const gaps = new Map<string, number>();
  const gap = (kanji: string) => {
    let value = gaps.get(kanji);
    if (value === undefined) {
      const model = known.get(kanji);
      value = model ? distance(drawn, model, Infinity) : Infinity;
      gaps.set(kanji, value);
    }
    return value;
  };
  const closest = (kanji: readonly string[]) => kanji.reduce((a, b) => (gap(b) < gap(a) ? b : a));

  const guesses = reading.closest(RIVALS);
  const best = guesses[0]!;
  const unknown = [...known.keys()].filter((kanji) => reading.score(kanji) === undefined && !expected.includes(kanji));
  const closestUnknown = closest(unknown);

  /** Whether the network knows a kanji, and the mistake it must not be. */
  const isRead = (kanji: string) =>
    reading.score(kanji) !== undefined && (!mistake || reading.score(mistake) !== undefined);
  const least = Math.max(LEAST_SCORE, reading.score(best)! - SCORE_MARGIN);
  const isLikely = (kanji: string) => reading.score(kanji)! >= least;
  const farthest = Math.min(
    FARTHEST,
    gap(closest([best, ...guesses.filter(isLikely)])) * LENIENCY,
    gap(closestUnknown) * LENIENCY_UNKNOWN,
  );
  const isMistake = (kanji: string) =>
    !!mistake && reading.score(kanji)! < reading.score(mistake)! && gap(kanji) * LENIENCY > gap(mistake);
  let accepted = expected.filter(
    (kanji) => isRead(kanji) && isLikely(kanji) && gap(kanji) <= farthest && !isMistake(kanji),
  );

  const unread = expected.filter((kanji) => !isRead(kanji));
  if (unread.length) {
    const nearest = gap(closest([...expected, ...guesses, ...unknown]));
    const limit = Math.min(nearest * LENIENCY_ALONE, mistake ? gap(mistake) : Infinity);
    if (nearest <= UNRECOGNISABLE) accepted.push(...unread.filter((kanji) => gap(kanji) <= limit));
  }
  const gapToHint = distance(drawn, shape(shown));
  accepted = accepted.filter((kanji) => gap(kanji) <= gapToHint);
  if (accepted.length) return { accepted: new Set(accepted), looksLike: closest(accepted) };

  const looksLike = gap(best) > gap(closestUnknown) * LENIENCY ? closestUnknown : best;
  // Naming the right kanji while refusing it would only confuse.
  const unclear = gap(looksLike) > UNRECOGNISABLE || expected.includes(looksLike);
  return { accepted: new Set(), looksLike: unclear ? null : looksLike };
}
