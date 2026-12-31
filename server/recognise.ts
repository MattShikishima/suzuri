/** A stroke as the points the pen passed through. Any scale works. */
export type Line = readonly (readonly [x: number, y: number])[];

const SAMPLES = 64;
const DIRECTION_WEIGHT = 0.5;
/** Points on each stroke, and on all of the ink, when looking for missing strokes. */
const STROKE_SAMPLES = 8;
const INK_SAMPLES = 256;

/** With more strokes too few than this, somebody joins them out of habit. */
const MOST_MISSING = 3;
/** How much worse a line must fit if it has to cover a stroke too, for that stroke to be missing. */
const SKIP_COST = 0.1;
/**
 * The other sign: a missing stroke is the closest one to less than this part of its share of the ink.
 * Divided by how many strokes there are too few, as with more of them some are likely joined.
 */
const LEAST_INK = 0.5;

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

/**
 * Which strokes of a kanji seem to be missing from the writing, counted from 0. Two signs
 * must agree: no line can be read as the stroke, not even as part of joined ones, and
 * hardly any ink is closest to it. The lines are expected in about the usual order.
 * In any other order fewer missing strokes are found.
 */
export function missing(strokes: readonly Line[], lines: readonly Line[]): number[] {
  const count = strokes.length - lines.length;
  if (count < 1 || count > MOST_MISSING) return [];
  // Dots that were only tapped count too, so give them a length.
  const drawn = lines.map((line): Line => {
    const [x, y] = line[0]!;
    return along([line], 1).length ? line : [[x, y], [x + 0.001, y]];
  });
  const ink = along(drawn, INK_SAMPLES);
  const frame = scaling(ink);
  place(ink, frame);
  const written = drawn.map((line) => place(along([line], STROKE_SAMPLES), frame));

  /** For each stroke: itself, and then joined to the one before it, the two before it, and so on. */
  const whole = scaling(along(strokes, INK_SAMPLES));
  const joined = strokes.map((_, last) =>
    Array.from({ length: Math.min(count, last) + 1 }, (_, more) =>
      place(along([strokes.slice(last - more, last + 1).flat()], STROKE_SAMPLES), whole),
    ),
  );
  // As in uncovered(), move the kanji to where it fits best, and look again.
  const [x, y] = [0, 1].map((axis) => refit(read(written, joined).fits, axis)) as [Refit, Refit];
  for (const stroke of joined.flat()) place(stroke, [x.mean, y.mean, x.scale, y.scale]);
  const { skipped, fits } = read(written, joined);
  if (!skipped.length) return [];

  const placed = joined.map(([stroke]) => stroke!);
  const closest = new Array<number>(strokes.length).fill(0);
  for (let i = 0; i < ink.length; i += 4) closest[nearest(placed, ink, i)]!++;
  const lengths = strokes.map((stroke) =>
    stroke.slice(1).reduce((sum, [x, y], i) => sum + Math.hypot(x - stroke[i]![0], y - stroke[i]![1]), 0),
  );
  const total = lengths.reduce((a, b) => a + b, 0);
  return skipped.filter(
    (i) =>
      closest[i]! / INK_SAMPLES < ((LEAST_INK / count) * lengths[i]!) / total &&
      // Written out of order, or read as that stroke only because of a stray mark.
      !fits.some((fit) => apart(placed[i]!, fit.closest) < fit.gap),
  );
}

/** A way to read lines as the strokes of a kanji. */
interface Way {
  cost: number;
  /** The strokes that no line was read as. */
  skipped: readonly number[];
  /** What each line was read as. */
  fits: readonly Fit[];
}

/** The best way to read the lines, in order, as one or more strokes each. Strokes may be skipped, at a cost. */
function read(lines: readonly Float32Array[], joined: readonly (readonly Float32Array[])[]): Way {
  const none: Way = { cost: Infinity, skipped: [], fits: [] };
  /** Add the ways that skip a stroke. ways[n] is the best way to read the lines so far as the first n strokes. */
  const withSkips = (ways: Way[]) => {
    for (let n = 1; n <= joined.length; n++) {
      const { cost, skipped, fits } = ways[n - 1]!;
      if (cost + SKIP_COST < (ways[n] ??= none).cost) ways[n] = { cost: cost + SKIP_COST, skipped: [...skipped, n - 1], fits };
    }
    return ways;
  };
  let ways = withSkips([{ ...none, cost: 0 }]);
  for (const line of lines) {
    const next = joined.map((strokes, last) => {
      let best = none;
      strokes.forEach((stroke, more) => {
        const before = ways[last - more]!;
        const gap = apart(stroke, line);
        if (before.cost + gap >= best.cost) return;
        best = { ...before, cost: before.cost + gap, fits: [...before.fits, { stroke, closest: line, gap }] };
      });
      return best;
    });
    ways = withSkips([none, ...next]);
  }
  return ways.at(-1)!;
}

/** How far two lines are apart on average, from start to end. */
function apart(a: Float32Array, b: Float32Array): number {
  let sum = 0;
  for (let i = 0; i < a.length; i += 4) sum += (a[i]! - b[i]!) ** 2 + (a[i + 1]! - b[i + 1]!) ** 2;
  return sum / (a.length / 4);
}

/** Which of the strokes is closest to the point at `at`, in place and direction. */
function nearest(strokes: readonly Float32Array[], points: Float32Array, at: number): number {
  const [x, y, dx, dy] = points.subarray(at, at + 4) as unknown as [number, number, number, number];
  let [least, index] = [Infinity, 0];
  strokes.forEach((stroke, n) => {
    for (let i = 0; i < stroke.length; i += 4) {
      const parallel = dx * stroke[i + 2]! + dy * stroke[i + 3]!;
      const gap = (x - stroke[i]!) ** 2 + (y - stroke[i + 1]!) ** 2 + DIRECTION_WEIGHT * (1 - parallel * parallel);
      if (gap < least) [least, index] = [gap, n];
    }
  });
  return index;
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
