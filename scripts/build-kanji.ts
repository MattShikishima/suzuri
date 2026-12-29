// Turns KanjiVG into the stroke data used for grading and model answers.
// Usage: npm run build-kanji -- path/to/kanjivg.xml
import { readFileSync, writeFileSync } from 'node:fs';

const CURVE_STEPS = 4;
const input = process.argv[2];
if (!input) {
  console.error('Usage: npm run build-kanji -- path/to/kanjivg.xml');
  process.exit(1);
}

/** Flatten an SVG path into [x, y, x, y, …], rounded to whole units of 109. */
function flatten(path: string): number[] {
  const tokens = path.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)/g) ?? [];
  const out: number[] = [];
  let i = 0;
  let command = '';
  let [x, y] = [0, 0];
  // The previous curve's second control point, which S and s mirror.
  let [controlX, controlY] = [0, 0];
  const next = () => Number(tokens[i++]);
  const add = (px: number, py: number) => {
    const [rx, ry] = [Math.round(px), Math.round(py)];
    if (rx !== out.at(-2) || ry !== out.at(-1)) out.push(rx, ry);
  };

  while (i < tokens.length) {
    if (/[a-zA-Z]/.test(tokens[i]!)) command = tokens[i++]!;
    const relative = command === command.toLowerCase();
    const [baseX, baseY] = relative ? [x, y] : [0, 0];
    switch (command.toUpperCase()) {
      case 'M':
      case 'L':
        x = controlX = baseX + next();
        y = controlY = baseY + next();
        add(x, y);
        // Further pairs after a move are lines.
        command = relative ? 'l' : 'L';
        break;
      case 'C':
      case 'S': {
        const smooth = command.toUpperCase() === 'S';
        const x1 = smooth ? 2 * x - controlX : baseX + next();
        const y1 = smooth ? 2 * y - controlY : baseY + next();
        const x2 = baseX + next();
        const y2 = baseY + next();
        const x3 = baseX + next();
        const y3 = baseY + next();
        for (let step = 1; step <= CURVE_STEPS; step++) {
          const t = step / CURVE_STEPS;
          const u = 1 - t;
          const [a, b, c, d] = [u ** 3, 3 * u * u * t, 3 * u * t * t, t ** 3];
          add(a * x + b * x1 + c * x2 + d * x3, a * y + b * y1 + c * y2 + d * y3);
        }
        [x, y, controlX, controlY] = [x3, y3, x2, y2];
        break;
      }
      default:
        throw new Error(`Unsupported path command "${command}" in ${path}`);
    }
  }
  return out;
}

/** Drop points that sit within one unit of the line between their neighbours. */
function simplify(flat: number[]): number[] {
  const out = flat.slice(0, 2);
  for (let i = 2; i < flat.length - 2; i += 2) {
    const [ax, ay] = [out.at(-2)!, out.at(-1)!];
    const [px, py] = [flat[i]!, flat[i + 1]!];
    const [dx, dy] = [flat[i + 2]! - ax, flat[i + 3]! - ay];
    const length = Math.hypot(dx, dy);
    const ahead = (px - ax) * dx + (py - ay) * dy;
    const between = ahead > 0 && ahead < length * length;
    const offset = Math.abs((px - ax) * dy - (py - ay) * dx) / (length || 1);
    if (!between || offset >= 1) out.push(px, py);
  }
  return flat.length > 2 ? [...out, ...flat.slice(-2)] : out;
}

const kanji: Record<string, number[][]> = {};
const entries = readFileSync(input, 'utf8').matchAll(
  /<kanji id="kvg:kanji_([0-9a-f]+)">([\s\S]*?)<\/kanji>/g,
);
for (const [, code, body] of entries) {
  const character = String.fromCodePoint(parseInt(code!, 16));
  if (!/\p{Script=Han}/u.test(character)) continue;
  kanji[character] = [...body!.matchAll(/ d="([^"]+)"/g)].map((match) => simplify(flatten(match[1]!)));
}

const output = new URL('../data/kanji.json', import.meta.url);
const source = 'KanjiVG (http://kanjivg.tagaini.net), © Ulrich Apel, CC BY-SA 3.0, simplified';
writeFileSync(output, JSON.stringify({ source, kanji }));
console.log(`Wrote ${Object.keys(kanji).length} kanji.`);
