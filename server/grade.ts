import type { FlatStroke } from '../shared/protocol.ts';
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

/** An answer may be this much further away than the best match. */
const LENIENCY = 1.15;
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
 * Grade one word, given the strokes in each box. Lenient: stroke order, count
 * and direction are ignored, and any of the `variants` of a kanji will do.
 *
 * With a `mistake`, the exact form matters: variants don't count, and neither
 * does writing that is closer to the mistake.
 */
export function grade(
  boxes: readonly (readonly Line[])[],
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
    readKanji(lines, possible.flatMap((a) => a.spellings[i]!), known, mistakes[i]),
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

function readKanji(
  lines: readonly Line[],
  candidates: readonly string[],
  known: Known,
  mistake?: string,
): { accepted: Set<string>; looksLike: string | null } {
  const drawn = shape(lines);
  if (!drawn.length) return { accepted: new Set(), looksLike: null };

  let best = Infinity;
  let looksLike: string | null = null;
  const consider = (kanji: string, model: Float32Array, limit: number) => {
    const gap = distance(drawn, model, limit);
    if (gap < best) [best, looksLike] = [gap, kanji];
    return gap;
  };
  // Candidates first: they need exact scores, and a close one speeds up the rest.
  const own = new Map<string, number>();
  for (const kanji of candidates) {
    const model = known.get(kanji);
    if (model) own.set(kanji, consider(kanji, model, Infinity));
  }
  for (const [kanji, model] of known) consider(kanji, model, best);

  if (best > UNRECOGNISABLE) return { accepted: new Set(), looksLike: null };
  const wrong = mistake && known.get(mistake);
  const limit = wrong ? distance(drawn, wrong, Infinity) : Infinity;
  const accepted = [...own].filter(([, gap]) => gap <= best * LENIENCY && gap <= limit);
  return { accepted: new Set(accepted.map(([kanji]) => kanji)), looksLike };
}
