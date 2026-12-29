import type { Line } from './recognise.ts';

/** The picture is this many pixels wide and high. */
export const SIZE = 64;
/** Empty pixels around the writing. */
const MARGIN = 4;
/** Half the width of a line, in pixels. */
const RADIUS = 1.75;

/**
 * Draw strokes as large as they fit, without changing their proportions. Pixels
 * go row by row, from 0 for paper to 1 for ink.
 */
export function draw(lines: readonly Line[]): Float32Array {
  const pixels = new Float32Array(SIZE * SIZE);
  const points = lines.flat();
  if (!points.length) return pixels;
  const [xs, ys] = [points.map((p) => p[0]), points.map((p) => p[1])];
  const [left, right] = [Math.min(...xs), Math.max(...xs)];
  const [top, bottom] = [Math.min(...ys), Math.max(...ys)];
  const scale = (SIZE - 2 * MARGIN) / Math.max(right - left, bottom - top, 1e-6);
  const toX = (x: number) => (x - (left + right) / 2) * scale + SIZE / 2;
  const toY = (y: number) => (y - (top + bottom) / 2) * scale + SIZE / 2;

  for (const line of lines) {
    for (let i = 0; i < line.length; i++) {
      // A dot is a line from a point to itself.
      const [from, to] = [line[Math.max(0, i - 1)]!, line[i]!];
      drawLine(pixels, toX(from[0]), toY(from[1]), toX(to[0]), toY(to[1]));
    }
  }
  return pixels;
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
