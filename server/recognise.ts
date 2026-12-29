/** A stroke as the points the pen passed through. Any scale works. */
export type Line = readonly (readonly [x: number, y: number])[];

const SAMPLES = 64;
const DIRECTION_WEIGHT = 0.5;

/**
 * Turn a character into evenly spaced points along its ink, each with the
 * direction of the line there: [x, y, dx, dy, x, y, dx, dy, …].
 *
 * Position and size are evened out. Stroke order, stroke count and the
 * direction a stroke was written in do not affect the comparison.
 */
export function shape(lines: readonly Line[]): Float32Array {
  const segments: { x: number; y: number; dx: number; dy: number; length: number }[] = [];
  let total = 0;
  for (const line of lines) {
    for (let i = 1; i < line.length; i++) {
      const [x, y] = line[i - 1]!;
      const [x2, y2] = line[i]!;
      const length = Math.hypot(x2 - x, y2 - y);
      if (length === 0) continue;
      segments.push({ x, y, dx: (x2 - x) / length, dy: (y2 - y) / length, length });
      total += length;
    }
  }
  const out = new Float32Array(segments.length ? SAMPLES * 4 : 0);
  if (!out.length) return out;

  let index = 0;
  let before = 0;
  for (let n = 0; n < SAMPLES; n++) {
    const target = ((n + 0.5) / SAMPLES) * total;
    while (index < segments.length - 1 && before + segments[index]!.length < target) {
      before += segments[index]!.length;
      index++;
    }
    const s = segments[index]!;
    out.set([s.x + s.dx * (target - before), s.y + s.dy * (target - before), s.dx, s.dy], n * 4);
  }

  // Centre on the ink and scale each axis by its spread. The floor keeps flat
  // characters such as 一 from being stretched into noise.
  const [meanX, spreadX] = spread(out, 0);
  const [meanY, spreadY] = spread(out, 1);
  const floor = 0.4 * Math.max(spreadX, spreadY);
  const scaleX = 1 / Math.max(spreadX, floor);
  const scaleY = 1 / Math.max(spreadY, floor);
  for (let i = 0; i < out.length; i += 4) {
    out[i] = (out[i]! - meanX) * scaleX;
    out[i + 1] = (out[i + 1]! - meanY) * scaleY;
    const dx = out[i + 2]! * scaleX;
    const dy = out[i + 3]! * scaleY;
    const length = Math.hypot(dx, dy);
    out[i + 2] = dx / length;
    out[i + 3] = dy / length;
  }
  return out;
}

function spread(values: Float32Array, offset: number): [mean: number, deviation: number] {
  let sum = 0;
  let squares = 0;
  for (let i = offset; i < values.length; i += 4) {
    sum += values[i]!;
    squares += values[i]! ** 2;
  }
  const mean = sum / SAMPLES;
  return [mean, Math.sqrt(Math.max(0, squares / SAMPLES - mean ** 2))];
}

const nearestToB = new Float32Array(SAMPLES);

/**
 * Average gap between each point and its nearest counterpart, both ways. 0 is a
 * perfect match. Returns Infinity as soon as the result must exceed `limit`.
 */
export function distance(a: Float32Array, b: Float32Array, limit = Infinity): number {
  const most = limit * 2 * SAMPLES;
  nearestToB.fill(Infinity);
  let sum = 0;
  for (let i = 0; i < a.length; i += 4) {
    const [ax, ay, adx, ady] = [a[i]!, a[i + 1]!, a[i + 2]!, a[i + 3]!];
    let nearest = Infinity;
    for (let j = 0, n = 0; j < b.length; j += 4, n++) {
      const x = ax - b[j]!;
      const y = ay - b[j + 1]!;
      const parallel = adx * b[j + 2]! + ady * b[j + 3]!;
      // Rounding can push parallel just past 1; a gap must never go below 0.
      const gap = x * x + y * y + DIRECTION_WEIGHT * Math.max(0, 1 - parallel * parallel);
      if (gap < nearest) nearest = gap;
      if (gap < nearestToB[n]!) nearestToB[n] = gap;
    }
    sum += nearest;
    if (sum > most) return Infinity;
  }
  for (const gap of nearestToB) sum += gap;
  return sum / (2 * SAMPLES);
}
