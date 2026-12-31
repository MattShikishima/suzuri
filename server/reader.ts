import { existsSync, readFileSync } from 'node:fs';
import * as ort from 'onnxruntime-web/wasm';
import { draw, SIZE } from './raster.ts';
import type { Line } from './recognise.ts';

/** What the network makes of one box. */
export interface Reading {
  /** The most likely kanji first, of those the network knows. */
  closest(count: number): string[];
  /** Higher is more likely. Only the difference between two kanji means anything. */
  score(kanji: string): number | undefined;
  /** Whether the network never saw this kanji, so that its score is less certain. */
  isAdded(kanji: string): boolean;
  /** What the network saw in the picture. Its last step turns this into the scores. */
  features: Float32Array;
}

export type Read = (boxes: readonly (readonly Line[])[]) => Promise<Reading[]>;

/** classes.json: that last step for kanji the network never saw, made by scripts/build-classes.ts. */
export interface ClassesFile {
  source: string;
  kanji: string;
  /** For each kanji, a weight for every feature and then a constant. Float32, in base64. */
  weights: string;
}

/** The network's name for the features. */
export const FEATURES = 'linear_DequantizeLinear_Output';
/** Scores of the added kanji are about this much too low, as their weights are only estimates. */
const ADDED_BONUS = 1;

/** The network can't tell these apart, as they only differ in size. */
const SAME = new Map([['囗', '口']]);
const usual = (kanji: string) => SAME.get(kanji) ?? kanji;

/** Load the network from data/model, and add kanji to it. Returns null if it hasn't been downloaded. */
export async function loadReader(folder: URL, added?: ClassesFile): Promise<Read | null> {
  const [modelFile, labelFile] = [new URL('model.onnx', folder), new URL('labels.txt', folder)];
  if (!existsSync(modelFile) || !existsSync(labelFile)) return null;
  // Its kana are left out: ニ and ト would beat 二 and 卜.
  const classes = [...readFileSync(labelFile, 'utf8').trim()]
    .map((label, index) => ({ kanji: usual(label), index }))
    .filter(({ kanji }) => /\p{Script=Han}/u.test(kanji));

  // One thread is fast enough, and keeps the answers in the order they came.
  ort.env.wasm.numThreads = 1;
  const session = await ort.InferenceSession.create(readFileSync(modelFile));
  // It was downloaded by an older version of this project.
  if (!session.outputNames.includes(FEATURES)) return null;

  const addedKanji = [...(added?.kanji ?? '')];
  const isAdded = new Set(addedKanji);
  const weights = new Float32Array(new Uint8Array(Buffer.from(added?.weights ?? '', 'base64')).buffer);

  async function readBox(lines: readonly Line[]): Promise<Reading> {
    const image = new ort.Tensor('float32', draw(lines), [1, 1, SIZE, SIZE]);
    const output = await session.run({ image }, ['linear_1', FEATURES]);
    const raw = output.linear_1!.data as Float32Array;
    const features = output[FEATURES]!.data as Float32Array;
    const scores = new Map<string, number>();
    for (const { kanji, index } of classes) {
      scores.set(kanji, Math.max(raw[index]!, scores.get(kanji) ?? -Infinity));
    }
    let at = 0;
    for (const kanji of addedKanji) {
      let score = ADDED_BONUS;
      for (const feature of features) score += feature * weights[at++]!;
      scores.set(kanji, score + weights[at++]!);
    }
    return {
      closest: (count) =>
        [...scores]
          .sort((a, b) => b[1] - a[1])
          .slice(0, count)
          .map(([kanji]) => kanji),
      score: (kanji) => scores.get(usual(kanji)),
      isAdded: (kanji) => isAdded.has(kanji),
      features,
    };
  }

  const read: Read = async (boxes) => {
    const readings: Reading[] = [];
    for (const lines of boxes) readings.push(await readBox(lines));
    return readings;
  };
  // The first time is slow, so don't leave it to a player.
  await read([[[[0, 0], [1, 1]]]]);
  return read;
}
