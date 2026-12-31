// Made-up handwriting: the strokes in data/kanji.json, written more or less untidily.
import { readFileSync } from 'node:fs';
import type { KanjiFile } from '../server/grade.ts';
import type { Line } from '../server/recognise.ts';

const file: KanjiFile = JSON.parse(readFileSync(new URL('../data/kanji.json', import.meta.url), 'utf8'));

export function model(kanji: string): [number, number][][] {
  return file.kanji[kanji]!.map((flat) =>
    Array.from({ length: flat.length / 2 }, (_, i) => [flat[i * 2]!, flat[i * 2 + 1]!]),
  );
}

/** Repeatable random numbers from -1 to 1. */
function noise(seed: number): () => number {
  return () => {
    seed = (seed * 1103515245 + 12345) % 2147483648;
    return (seed / 2147483648) * 2 - 1;
  };
}

/** Untidy writing: strokes shift and stretch, points wobble, the whole leans. */
export function untidy(kanji: string, seed: number, amount: number): [number, number][][] {
  const random = noise(seed);
  const lean = random() * 0.02 * amount;
  const stretch = 1 + random() * 0.04 * amount;
  return model(kanji).map((line) => {
    const [shiftX, shiftY, scale] = [random() * amount, random() * amount, 1 + random() * 0.04 * amount];
    const [originX, originY] = line[0]!;
    return line.map(([x, y]) => {
      const px = originX + (x - originX) * scale + shiftX + random() * amount * 0.4;
      const py = originY + (y - originY) * scale + shiftY + random() * amount * 0.4;
      return [px * stretch + py * lean, py];
    });
  });
}

/** The diagonal of the ink. */
function size(lines: readonly Line[]): number {
  const [xs, ys] = [0, 1].map((axis) => lines.flat().map((point) => point[axis]!)) as [number[], number[]];
  return Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
}

/** Leave the pen down between some of the strokes that end near where the next one starts. */
export function joined(lines: readonly Line[], seed: number, often: number): Line[] {
  const random = noise(seed);
  const near = size(lines) * 0.3;
  const out: Line[] = [];
  for (const line of lines) {
    const last = out.at(-1);
    const [end, start] = [last?.at(-1), line[0]!];
    const isNear = end && Math.hypot(end[0] - start[0], end[1] - start[1]) < near;
    if (random() < often * 2 - 1 && isNear) out[out.length - 1] = [...last!, ...line];
    else out.push(line);
  }
  return out;
}

/** Leave short marks on the strokes, as when the pen slips. */
export function marked(lines: readonly Line[], seed: number, count: number): Line[] {
  const random = noise(seed);
  const pick = <T>(from: readonly T[]) => from[Math.floor(((random() + 1) / 2) * from.length)]!;
  const length = size(lines) * 0.05;
  return [
    ...lines,
    ...Array.from({ length: count }, (): Line => {
      const [x, y] = pick(pick(lines));
      return [[x, y], [x + random() * length, y + random() * length]];
    }),
  ];
}
