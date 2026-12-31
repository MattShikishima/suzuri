import type { FlatStroke } from '../shared/protocol.ts';
import type { Reading } from './reader.ts';
import { distance, missing, shape, uncovered, type Line } from './recognise.ts';

/** kanji.json: strokes in a 109 by 109 square. */
export interface KanjiFile {
  source: string;
  kanji: Record<string, FlatStroke[]>;
  /** Strokes that are also correct to leave out, counted from 0, such as a dot of the 辶 in 遜. */
  optional?: Record<string, number[]>;
}

export interface Grade {
  /** The accepted answer that was written, or null if none was. */
  answer: string | null;
  /** What the writing looks most like, with ？ for anything unreadable. */
  readAs: string;
  /** If it is right, which strokes of each kanji in `readAs` seem to be missing. */
  missing?: number[][];
}

/** How far the network's score for an answer may be below its score for the best kanji. */
const SCORE_MARGIN = 3;
/** This much further for kanji it never saw, as their scores are only estimates. */
const ADDED_MARGIN = 2;
/** Below this score it is guessing, as it does for scribbles. Real writing scores about 15. */
const LEAST_SCORE = 5;
/** An answer's shape may be this far from the writing. Real writing is within about 0.2. */
const FARTHEST = 0.3;
/** How many times further away an answer's shape may be than the closest other likely kanji's. */
const LENIENCY = 1.3;
/** How many of the network's guesses to compare shapes with. */
const RIVALS = 50;

/**
 * What each stroke too few and too many costs a kanji, in points of the network's score.
 * It only matters next to another likely kanji. People join strokes, so too few say less.
 */
const COST_TOO_FEW = 1;
const COST_TOO_MANY = 1.5;
/** With this many strokes too few, a part may have been left out. Or 灬 was written as a line. */
const PART = 3;
/** Then the missing strokes may be this far from the ink. Joined ones hardly ever are. */
const FARTHEST_PART = 0.25;

/** Between a kanji and its mistake: how much closer in shape the right stroke count makes it. */
const COUNT_WEIGHT = 0.01;
/** The same for each point of the network's score, of which at most 10 count. */
const SCORE_WEIGHT = 0.005;

/** Beyond this, naming a lookalike would be a wild guess. Neat writing scores about 0.1. */
const UNRECOGNISABLE = 0.25;

/** variants.json: pairs of kanji that are the 旧字体 or 異体字 of each other. */
export interface VariantsFile {
  source: string;
  pairs: string;
}

/** How a kanji is usually written. */
export interface Model {
  shape: Float32Array;
  strokes: readonly Line[];
  optional: readonly number[];
}

type Known = ReadonlyMap<string, Model>;
type Variants = ReadonlyMap<string, readonly string[]>;

export function prepare(file: KanjiFile): Map<string, Model> {
  return new Map(
    Object.entries(file.kanji).map(([kanji, flat]) => {
      const strokes = flat.map(toLine);
      return [kanji, { shape: shape(strokes), strokes, optional: file.optional?.[kanji] ?? [] }];
    }),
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
 * them. Stroke order and direction are ignored, and any of the `variants` of a kanji
 * will do. The number of strokes only matters if another kanji fits it better, or if
 * a part seems to be missing.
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
  const readAs = read.map(({ looksLike }) => looksLike ?? '？');
  if (!written) return { answer: null, readAs: readAs.join('') };
  const asked = [...written.answer];
  const missing = read.map(({ accepted }, i) => {
    const { kanji, strokes } = missingStrokes(asked[i]!, accepted, boxes[i]!, known);
    if (strokes.length) readAs[i] = kanji;
    return strokes;
  });
  return { answer: written.answer, readAs: readAs.join(''), missing };
}

/**
 * Which strokes seem to be missing, and from which of the accepted spellings: the one that
 * lacks the fewest, or `asked` if several do. 者 has a stroke less than its 旧字体, and may
 * look more like that, but then nothing is missing.
 */
export function missingStrokes(
  asked: string,
  accepted: ReadonlySet<string>,
  lines: readonly Line[],
  known: Known,
): { kanji: string; strokes: number[] } {
  const found = [...accepted].map((kanji) => {
    const { strokes, optional } = known.get(kanji)!;
    return { kanji, strokes: missing(strokes, lines).filter((i) => !optional.includes(i)) };
  });
  const isAsked = ({ kanji }: { kanji: string }) => Number(kanji === asked);
  return found.sort((a, b) => a.strokes.length - b.strokes.length || isAsked(b) - isAsked(a))[0]!;
}

/** The ways to write each kanji. A repeat of the one before it can also be 々, and the other way round. */
function spellings(answer: string, variants: Variants): string[][] {
  const ways = (kanji: string) => [kanji, ...(variants.get(kanji) ?? [])];
  return [...answer].map((kanji, i, all) => {
    const before = all[i - 1];
    if (before && kanji === '々') return [kanji, ...ways(before)];
    return kanji === before ? [...ways(kanji), '々'] : ways(kanji);
  });
}

/** Find which of the `expected` kanji a box could be, and what to call it if none. */
export function readKanji(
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
      value = model ? distance(drawn, model.shape) : Infinity;
      gaps.set(kanji, value);
    }
    return value;
  };
  const closest = (kanji: readonly string[]) => kanji.reduce((a, b) => (gap(b) < gap(a) ? b : a));

  const written = lines.filter((line) => shape([line]).length).length;
  /** Dots without any length: short strokes that were only tapped, or taps by accident. */
  const taps = lines.length - written;
  /** How many strokes too many were written. Below 0 if there are too few, even with the taps. */
  const extra = (kanji: string) => {
    const more = written - known.get(kanji)!.strokes.length;
    return more < 0 ? Math.min(0, more + taps) : more;
  };
  const score = (kanji: string) => reading.score(kanji) ?? -Infinity;
  /** The network's score, less what a wrong number of strokes costs. */
  const evidence = (kanji: string) =>
    score(kanji) - Math.max(-extra(kanji) * COST_TOO_FEW, extra(kanji) * COST_TOO_MANY);

  const guesses = reading.closest(RIVALS).filter((kanji) => known.has(kanji));
  const best = guesses[0]!;
  const least = Math.max(LEAST_SCORE, score(best) - SCORE_MARGIN);
  const rivals = guesses.filter((kanji) => score(kanji) >= least);
  const farthest = Math.min(FARTHEST, gap(closest([best, ...rivals])) * LENIENCY);

  const margin = (kanji: string) => (reading.isAdded(kanji) ? ADDED_MARGIN : 0);
  const isLikely = (kanji: string) => score(kanji) + margin(kanji) >= least && gap(kanji) <= farthest;
  /** A part too many, as in 萢 for 范, hardly changes the score or the shape. */
  const isOutdone = (kanji: string) =>
    rivals.some(
      (other) =>
        gap(other) <= gap(kanji) * LENIENCY && evidence(other) - evidence(kanji) > SCORE_MARGIN + margin(kanji),
    );
  const isWhole = (kanji: string) =>
    extra(kanji) > -PART || uncovered(known.get(kanji)!.strokes, lines, -extra(kanji)) <= FARTHEST_PART;
  const gapToHint = distance(drawn, shape(shown));

  let accepted = expected.filter(
    (kanji) => known.has(kanji) && isLikely(kanji) && isWhole(kanji) && gap(kanji) <= gapToHint,
  );
  if (mistake && known.has(mistake) && !expected.includes(mistake)) {
    /** From 1 for the number of strokes of a kanji to -1 for the mistake's. */
    const count = (kanji: string) =>
      (Math.abs(extra(mistake)) - Math.abs(extra(kanji))) / (Math.abs(extra(mistake) - extra(kanji)) || 1);
    const byScore = (kanji: string) => Math.max(-10, Math.min(10, score(kanji) - score(mistake)));
    const isMistake = (kanji: string) =>
      gap(mistake) - gap(kanji) + count(kanji) * COUNT_WEIGHT + byScore(kanji) * SCORE_WEIGHT < 0;
    if (accepted.length && accepted.every(isMistake)) return { accepted: new Set(), looksLike: mistake };
    accepted = accepted.filter((kanji) => !isMistake(kanji));
  } else {
    accepted = accepted.filter((kanji) => !isOutdone(kanji));
  }
  if (accepted.length) return { accepted: new Set(accepted), looksLike: closest(accepted) };

  const looksLike = rivals.reduce((a, b) => (evidence(b) > evidence(a) ? b : a), best);
  // Naming the right kanji while refusing it would only confuse.
  const unclear = gap(looksLike) > UNRECOGNISABLE || expected.includes(looksLike);
  return { accepted: new Set(), looksLike: unclear ? null : looksLike };
}
