/** A stroke as the points the pen passed through. Any scale works. */
export type Line = readonly (readonly [x: number, y: number])[];

const SAMPLES = 64;
const DIRECTION_WEIGHT = 0.5;
/** Points on each stroke, and on all of the ink, when looking for missing strokes. */
const STROKE_SAMPLES = 8;
const INK_SAMPLES = 256;

/**
 * Turn a character into evenly spaced points along its ink, each with the
 * direction of the line there: [x, y, dx, dy, x, y, dx, dy, …].
 *
 * Position and size are evened out. Stroke order, stroke count and the
 * direction a stroke was written in do not affect the comparison.
 */
export function shape(lines: readonly Line[]): Float32Array {
  const points = along(lines, SAMPLES);
  return place(points, scaling(points));
}

/** `count` evenly spaced points along the ink, each with the direction of the line. None if there is no ink. */
function along(lines: readonly Line[], count: number): Float32Array {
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
  const out = new Float32Array(segments.length ? count * 4 : 0);
  let index = 0;
  let before = 0;
  for (let n = 0; n < out.length / 4; n++) {
    const target = ((n + 0.5) / count) * total;
    while (index < segments.length - 1 && before + segments[index]!.length < target) {
      before += segments[index]!.length;
      index++;
    }
    const s = segments[index]!;
    out.set([s.x + s.dx * (target - before), s.y + s.dy * (target - before), s.dx, s.dy], n * 4);
  }
  return out;
}

/** What to take from x and y, and what to multiply them with after that. */
type Scaling = readonly [meanX: number, meanY: number, scaleX: number, scaleY: number];

/**
 * Centres on the ink and scales each axis by its spread. The floor keeps flat
 * characters such as 一 from being stretched into noise.
 */
function scaling(points: Float32Array): Scaling {
  const [meanX, spreadX] = spread(points, 0);
  const [meanY, spreadY] = spread(points, 1);
  const floor = 0.4 * Math.max(spreadX, spreadY);
  return [meanX, meanY, 1 / Math.max(spreadX, floor), 1 / Math.max(spreadY, floor)];
}

/** Move and scale points, in place. */
function place(points: Float32Array, [meanX, meanY, scaleX, scaleY]: Scaling): Float32Array {
  for (let i = 0; i < points.length; i += 4) {
    points[i] = (points[i]! - meanX) * scaleX;
    points[i + 1] = (points[i + 1]! - meanY) * scaleY;
    const dx = points[i + 2]! * scaleX;
    const dy = points[i + 3]! * scaleY;
    const length = Math.hypot(dx, dy);
    points[i + 2] = dx / length;
    points[i + 3] = dy / length;
  }
  return points;
}

/**
 * How far the `count` strokes of a kanji that fit the ink worst are from it, on
 * average. This is near 0 if strokes were only joined, and large if a part was left
 * out. The direction is ignored, as 灬 may be written as one line.
 */
export function uncovered(strokes: readonly Line[], ink: readonly Line[], count: number): number {
  const points = along(ink, INK_SAMPLES);
  place(points, scaling(points));
  const whole = scaling(along(strokes, SAMPLES));
  const placed = strokes.map((stroke) => place(along([stroke], STROKE_SAMPLES), whole));
  for (let round = 1; ; round++) {
    const fits = placed.map((stroke) => fitTo(stroke, points)).sort((a, b) => b.gap - a.gap);
    if (round === 3) return fits.slice(0, count).reduce((sum, { gap }) => sum + gap, 0) / count;
    // The writing was centred and scaled without the missing part. So move the kanji
    // to where its other strokes fit best, and look again.
    const [x, y] = [0, 1].map((axis) => refit(fits.slice(count), axis)) as [Refit, Refit];
    for (const stroke of placed) place(stroke, [x.mean, y.mean, x.scale, y.scale]);
  }
}

interface Fit {
  stroke: Float32Array;
  /** The closest point of the ink for each point of the stroke. */
  closest: Float32Array;
  /** How far those are, on average. */
  gap: number;
}

function fitTo(stroke: Float32Array, points: Float32Array): Fit {
  const closest = new Float32Array(stroke.length);
  let sum = 0;
  for (let i = 0; i < stroke.length; i += 4) {
    let least = Infinity;
    for (let j = 0; j < points.length; j += 4) {
      const gap = (stroke[i]! - points[j]!) ** 2 + (stroke[i + 1]! - points[j + 1]!) ** 2;
      if (gap >= least) continue;
      least = gap;
      closest[i] = points[j]!;
      closest[i + 1] = points[j + 1]!;
    }
    sum += least;
  }
  return { stroke, closest, gap: sum / (stroke.length / 4) };
}

interface Refit {
  mean: number;
  scale: number;
}

/** Bring strokes closest to the ink along one axis, without stretching them much. */
function refit(fits: readonly Fit[], axis: number): Refit {
  const pairs = fits.flatMap(({ stroke, closest }) =>
    Array.from({ length: stroke.length / 4 }, (_, i) => [stroke[i * 4 + axis]!, closest[i * 4 + axis]!] as const),
  );
  const [from, to] = [0, 1].map((n) => pairs.reduce((sum, pair) => sum + pair[n]!, 0) / pairs.length) as [number, number];
  let [both, own] = [0.05 * pairs.length, 0.05 * pairs.length];
  for (const [a, b] of pairs) {
    both += (a - from) * (b - to);
    own += (a - from) ** 2;
  }
  const scale = Math.min(1.3, Math.max(0.77, both / own));
  return { mean: from - to / scale, scale };
}

function spread(values: Float32Array, offset: number): [mean: number, deviation: number] {
  let sum = 0;
  let squares = 0;
  for (let i = offset; i < values.length; i += 4) {
    sum += values[i]!;
    squares += values[i]! ** 2;
  }
  const count = values.length / 4;
  const mean = sum / count;
  return [mean, Math.sqrt(Math.max(0, squares / count - mean ** 2))];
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
