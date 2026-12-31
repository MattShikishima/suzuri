import { readFileSync } from 'node:fs';
import { grade, prepare, prepareVariants, type Grade } from '../server/grade.ts';
import { loadReader } from '../server/reader.ts';
import type { Line } from '../server/recognise.ts';
export { model, untidy } from './writing.ts';

const read = (name: string) => JSON.parse(readFileSync(new URL(`../data/${name}`, import.meta.url), 'utf8'));
export const known = prepare(read('kanji.json'));
export const variants = prepareVariants(read('variants.json'));

const reader = await loadReader(new URL('../data/model/', import.meta.url), read('classes.json'));
if (!reader) throw new Error('The network that reads handwriting is missing. Run: npm run get-model');
export const readBoxes = reader;

/** Have the network read the boxes, then grade them. */
export async function gradeBoxes(
  boxes: readonly (readonly Line[])[],
  answers: readonly string[],
  options: Parameters<typeof grade>[4] = {},
): Promise<Grade> {
  return grade(boxes, await readBoxes(boxes), answers, known, options);
}
