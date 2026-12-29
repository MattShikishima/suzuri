import { readFileSync } from 'node:fs';
import { prepare, prepareVariants, type KanjiFile } from '../server/grade.ts';

const read = (name: string) => JSON.parse(readFileSync(new URL(`../data/${name}`, import.meta.url), 'utf8'));
const file: KanjiFile = read('kanji.json');
export const known = prepare(file);
export const variants = prepareVariants(read('variants.json'));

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
