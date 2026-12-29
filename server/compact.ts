import type { FlatStroke } from '../shared/protocol.ts';

/** Points closer together than this don't change how a stroke looks. */
const STEP = 0.012;
/** The most points kept for one player's answer. Five dense kanji fit easily. */
const MOST_POINTS = 5000;

/** Shrink writing before showing it to everyone, as tablets send far more detail than that needs. */
export function compact(boxes: readonly (readonly FlatStroke[])[]): FlatStroke[][] {
  let left = MOST_POINTS;
  const round = (value: number) => Math.round(value * 1000) / 1000;
  return boxes.map((strokes) =>
    strokes.flatMap((stroke) => {
      const out: FlatStroke = [];
      let [lastX, lastY] = [Infinity, Infinity];
      for (let i = 0; i < stroke.length && left > 0; i += 2) {
        const [x, y] = [stroke[i]!, stroke[i + 1]!];
        const isEnd = i === stroke.length - 2;
        if (!isEnd && Math.hypot(x - lastX, y - lastY) < STEP) continue;
        out.push(round(x), round(y));
        [lastX, lastY] = [x, y];
        left--;
      }
      return out.length ? [out] : [];
    }),
  );
}
