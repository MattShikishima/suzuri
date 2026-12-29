import { existsSync, readFileSync } from 'node:fs';
import * as ort from 'onnxruntime-web/wasm';
import { draw, SIZE } from './raster.ts';
import type { Line } from './recognise.ts';

/** What the network makes of one box. */
export interface Reading {
  /** The kanji it looks most like, of those the network knows. */
  best: string;
  /** The same, followed by the next most likely ones. */
  closest(count: number): string[];
  /** Higher is more likely. Only the difference between two kanji means anything. */
  score(kanji: string): number | undefined;
}

export type Read = (boxes: readonly (readonly Line[])[]) => Promise<Reading[]>;

/** The network can't tell these apart, as they only differ in size. */
const SAME = new Map([['囗', '口']]);
const usual = (kanji: string) => SAME.get(kanji) ?? kanji;

/** Load the network from data/model. Returns null if it hasn't been downloaded. */
export async function loadReader(folder: URL): Promise<Read | null> {
  const [modelFile, labelFile] = [new URL('model.onnx', folder), new URL('labels.txt', folder)];
  if (!existsSync(modelFile) || !existsSync(labelFile)) return null;
  // Its kana are left out: ニ and ト would beat 二 and 卜.
  const classes = [...readFileSync(labelFile, 'utf8').trim()]
    .map((label, index) => ({ kanji: usual(label), index }))
    .filter(({ kanji }) => /\p{Script=Han}/u.test(kanji));

  // One thread is fast enough, and keeps the answers in the order they came.
  ort.env.wasm.numThreads = 1;
  const session = await ort.InferenceSession.create(readFileSync(modelFile));

  async function readBox(lines: readonly Line[]): Promise<Reading> {
    const image = new ort.Tensor('float32', draw(lines), [1, 1, SIZE, SIZE]);
    const { linear_1: output } = await session.run({ image }, ['linear_1']);
    const raw = output!.data as Float32Array;
    const scores = new Map<string, number>();
    let best = usual(classes[0]!.kanji);
    for (const { kanji, index } of classes) {
      const score = Math.max(raw[index]!, scores.get(kanji) ?? -Infinity);
      scores.set(kanji, score);
      if (score > scores.get(best)!) best = kanji;
    }
    return {
      best,
      closest: (count) =>
        [...scores]
          .sort((a, b) => b[1] - a[1])
          .slice(0, count)
          .map(([kanji]) => kanji),
      score: (kanji) => scores.get(usual(kanji)),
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
