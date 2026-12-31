// Teaches the network the kanji in data/kanji.json that it never saw, from their strokes alone.
// Usage: npm run build-classes (takes 2 minutes)
//
// The network turns a picture into 128 features, and its last step gives each kanji a score with
// weights of its own for them. The kanji it knows show how those weights follow from what the
// kanji's untidy writing looks like to it. That gives the weights for the others.
import { readFileSync, writeFileSync } from 'node:fs';
import { toLine, type KanjiFile } from '../server/grade.ts';
import { loadReader, type ClassesFile, type Reading } from '../server/reader.ts';
import { joined, untidy } from '../test/writing.ts';

/** How untidy each picture of a kanji is, and how often the pen stays down between strokes. */
const PICTURES = [[0, 0], [2, 0], [3, 0], [4, 0], [4, 0.3], [5, 0], [3, 0.5], [6, 0]] as const;
/** Learn from at most this many known kanji. More makes no difference. */
const EXAMPLES = 1500;
/** Keeps the weights from following the examples too closely. */
const RIDGE = 0.01;

type Row = ArrayLike<number>;
interface Fit { weights: number[][]; constants: number[] }

const each = <T>(length: number, value: (i: number) => T) => Array.from({ length }, (_, i) => value(i));
const mean = (rows: readonly Row[], column: number) => rows.reduce((sum, row) => sum + row[column]!, 0) / rows.length;

/** Ridge regression: the weights that turn each input into its output, for every column of the outputs. */
function fit(inputs: readonly Row[], outputs: readonly Row[], ridge: number): Fit {
  const [count, size, columns] = [inputs.length, inputs[0]!.length, outputs[0]!.length];
  const means = each(size, (i) => mean(inputs, i));
  const spreads = each(size, (i) => Math.sqrt(inputs.reduce((sum, row) => sum + (row[i]! - means[i]!) ** 2, 0) / count));
  const outputMeans = each(columns, (i) => mean(outputs, i));
  // One row for each input column: how it goes with the others, then with each output column.
  const table = each(size, () => new Float64Array(size + columns));
  const x = new Float64Array(size);
  inputs.forEach((input, n) => {
    for (let i = 0; i < size; i++) x[i] = (input[i]! - means[i]!) / spreads[i]!;
    for (let i = 0; i < size; i++) {
      const row = table[i]!;
      for (let j = 0; j < size; j++) row[j]! += (x[i]! * x[j]!) / count;
      for (let j = 0; j < columns; j++) row[size + j]! += (x[i]! * (outputs[n]![j]! - outputMeans[j]!)) / count;
    }
  });
  // Gauss-Jordan elimination. No row swaps are needed, as the table is positive definite.
  table.forEach((row, i) => (row[i]! += ridge));
  table.forEach((row, i) => {
    const pivot = row[i]!;
    for (let j = i; j < row.length; j++) row[j]! /= pivot;
    for (const other of table) {
      const factor = other[i]!;
      if (other !== row && factor) for (let j = i; j < row.length; j++) other[j]! -= factor * row[j]!;
    }
  });
  const weights = each(columns, (column) => each(size, (i) => table[i]![size + column]! / spreads[i]!));
  const constants = weights.map((own, column) => outputMeans[column]! - own.reduce((sum, w, i) => sum + w * means[i]!, 0));
  return { weights, constants };
}

/** What a fit makes of one input. */
const apply = ({ weights, constants }: Fit, input: Row) =>
  weights.map((own, column) => own.reduce((sum, w, i) => sum + w * input[i]!, constants[column]!));

const dataFolder = new URL('../data/', import.meta.url);
const { kanji: strokes }: KanjiFile = JSON.parse(readFileSync(new URL('kanji.json', dataFolder), 'utf8'));
const read = await loadReader(new URL('model/', dataFolder));
if (!read) throw new Error('Run: npm run get-model');

/** What the network makes of each picture of a kanji, and the average of the features. */
async function look(kanji: string) {
  const code = kanji.codePointAt(0)!;
  const pictures = PICTURES.map(([amount, often], i) =>
    amount ? joined(untidy(kanji, code * 16 + i, amount), code * 16 + i, often) : strokes[kanji]!.map(toLine),
  );
  const readings = await read!(pictures);
  const features = readings.map((reading) => reading.features);
  return { readings, average: each(features[0]!.length, (i) => mean(features, i)) };
}

const [blank] = await read([[[[0, 0], [1, 1]]]]);
const isKnown = (kanji: string) => blank!.score(kanji) !== undefined;
const all = Object.keys(strokes);
const examples = all.filter(isKnown).filter((_, i, { length }) => i % Math.ceil(length / EXAMPLES) === 0);
const added = all.filter((kanji) => !isKnown(kanji));

const averages: number[][] = [];
/** Every fifth, as they take a lot of memory. */
const readings: Reading[] = [];
let seen = 0;
for (const kanji of examples) {
  const { readings: all, average } = await look(kanji);
  averages.push(average);
  readings.push(...all.filter(() => seen++ % 5 === 0));
}
// The network's own weights. Its scores follow from the features exactly, so any fit finds them.
const own = fit(readings.map((r) => r.features), readings.map((r) => examples.map((kanji) => r.score(kanji)!)), 0);
const toWeights = fit(averages, own.weights.map((w, i) => [...w, own.constants[i]!]), RIDGE);

const weights: number[] = [];
for (const kanji of added) weights.push(...apply(toWeights, (await look(kanji)).average));
const file: ClassesFile = {
  source: 'Made from kanji.json and DaKanji by scripts/build-classes.ts',
  kanji: added.join(''),
  weights: Buffer.from(new Float32Array(weights).buffer).toString('base64'),
};
writeFileSync(new URL('classes.json', dataFolder), JSON.stringify(file));
console.log(`Added ${added.length} kanji, learnt from ${examples.length} others.`);
