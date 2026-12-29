import type { Line } from './recognise.ts';

/** The picture is this many pixels wide and high. */
export const SIZE = 64;
/** Empty pixels around the writing. */
const MARGIN = 4;
/** Half the width of a line, in pixels. */
const RADIUS = 1.75;
/** Dots further than this outside the strokes are slips of the hand. In parts of the kanji's size. */
const STRAY = 0.2;
/** Stop after this much ink, in pixels. Real writing needs a tenth, but anyone can send a scribble. */
const MOST_INK = 100 * SIZE;

/**
 * Draw strokes as large as they fit, without changing their proportions. Pixels
 * go row by row, from 0 for paper to 1 for ink.
 */
export function draw(lines: readonly Line[]): Float32Array {
  const pixels = new Float32Array(SIZE * SIZE);
  if (!lines.length) return pixels;
  const [left, top, right, bottom] = frame(lines);
  const scale = (SIZE - 2 * MARGIN) / Math.max(right - left, bottom - top, 1e-6);
  const toX = (x: number) => (x - (left + right) / 2) * scale + SIZE / 2;
  const toY = (y: number) => (y - (top + bottom) / 2) * scale + SIZE / 2;

  let ink = 0;
  for (const line of lines) {
    for (let i = 0; i < line.length; i++) {
      // A dot is a line from a point to itself.
      const [from, to] = [line[Math.max(0, i - 1)]!, line[i]!];
      ink += Math.hypot(to[0] - from[0], to[1] - from[1]) * scale;
      if (ink > MOST_INK) return pixels;
      drawLine(pixels, toX(from[0]), toY(from[1]), toX(to[0]), toY(to[1]));
    }
  }
  return pixels;
}

type Frame = [left: number, top: number, right: number, bottom: number];

/** The edges of the writing, leaving out dots that are far from the rest. */
function frame(lines: readonly Line[]): Frame {
  const box: Frame = [Infinity, Infinity, -Infinity, -Infinity];
  const include = ([x, y]: Line[number]) => {
    box[0] = Math.min(box[0], x);
    box[1] = Math.min(box[1], y);
    box[2] = Math.max(box[2], x);
    box[3] = Math.max(box[3], y);
  };
  const isDot = (line: Line) => line.every(([x, y]) => x === line[0]![0] && y === line[0]![1]);
  const dots = lines.filter(isDot);
  const strokes = lines.filter((line) => !isDot(line));
  for (const line of strokes.length ? strokes : dots) line.forEach(include);
  const [left, top, right, bottom] = box;
  const slack = STRAY * Math.max(right - left, bottom - top);
  for (const [dot] of strokes.length ? dots : []) {
    const [x, y] = dot!;
    if (x >= left - slack && x <= right + slack && y >= top - slack && y <= bottom + slack) include(dot!);
  }
  return box;
}

/** Draw a line with round ends. The edge fades over one pixel. */
function drawLine(pixels: Float32Array, x1: number, y1: number, x2: number, y2: number): void {
  const reach = RADIUS + 0.5;
  const [dx, dy] = [x2 - x1, y2 - y1];
  const length2 = dx * dx + dy * dy;
  const firstRow = Math.max(0, Math.floor(Math.min(y1, y2) - reach));
  const lastRow = Math.min(SIZE - 1, Math.ceil(Math.max(y1, y2) + reach));
  const firstColumn = Math.max(0, Math.floor(Math.min(x1, x2) - reach));
  const lastColumn = Math.min(SIZE - 1, Math.ceil(Math.max(x1, x2) + reach));
  for (let row = firstRow; row <= lastRow; row++) {
    for (let column = firstColumn; column <= lastColumn; column++) {
      const [px, py] = [column + 0.5 - x1, row + 0.5 - y1];
      const along = length2 ? Math.min(1, Math.max(0, (px * dx + py * dy) / length2)) : 0;
      const ink = Math.min(1, reach - Math.hypot(px - along * dx, py - along * dy));
      const at = row * SIZE + column;
      if (ink > pixels[at]!) pixels[at] = ink;
    }
  }
}
