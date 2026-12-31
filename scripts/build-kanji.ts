// Turns KanjiVG into the stroke data used for grading and model answers, and puts together
// the kanji it lacks from the parts of others, as data/rare-kanji.txt says.
// Usage: npm run build-kanji -- path/to/kanjivg/kanji
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const CURVE_STEPS = 4;
const input = process.argv[2];
if (!input) {
  console.error('Usage: npm run build-kanji -- path/to/kanjivg/kanji');
  process.exit(1);
}

/** Where a point goes. */
type Move = (x: number, y: number) => readonly [x: number, y: number];

/** Flatten an SVG path into [x, y, x, y, …], moved and then rounded to whole units of 109. */
function flatten(path: string, move: Move = (x, y) => [x, y]): number[] {
  const tokens = path.match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)/g) ?? [];
  const out: number[] = [];
  let i = 0;
  let command = '';
  let [x, y] = [0, 0];
  // The previous curve's second control point, which S and s mirror.
  let [controlX, controlY] = [0, 0];
  const next = () => Number(tokens[i++]);
  const add = (px: number, py: number) => {
    const [rx, ry] = move(px, py).map(Math.round) as [number, number];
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
      case 'Q': {
        const [x1, y1, x2, y2] = [baseX + next(), baseY + next(), baseX + next(), baseY + next()];
        for (let step = 1; step <= CURVE_STEPS; step++) {
          const t = step / CURVE_STEPS;
          const u = 1 - t;
          add(u * u * x + 2 * u * t * x1 + t * t * x2, u * u * y + 2 * u * t * y1 + t * t * y2);
        }
        [x, y, controlX, controlY] = [x2, y2, x2, y2];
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

/** The paths in the file of a code point, such as 51ac for 冬. */
function pathsOf(code: string): string[] {
  const svg = readFileSync(join(input!, `${code.padStart(5, '0')}.svg`), 'utf8');
  return [...svg.matchAll(/<path [^>]*\bd="([^"]+)"/g)].map((match) => match[1]!);
}

/** "1-3+15" means strokes 1, 2, 3 and 15. */
function numbers(strokes: string): number[] {
  return strokes.split('+').flatMap((run) => {
    const [first, last = first] = run.split('-').map(Number) as [number, number?];
    return Array.from({ length: last! - first + 1 }, (_, i) => first + i);
  });
}

/**
 * The strokes of a kanji from its parts, which are separated by semicolons:
 * - 冫:51ac:4-5:1.582,1.697,-33.462,-78.967 takes strokes 4 and 5 of U+51AC. The last
 *   numbers scale them and shift them: x by the first and third, y by the others.
 * - 匚:=:M60,64L75,64|M60,64L60,93L76,92 gives the paths themselves.
 */
function assemble(recipe: string): number[][] {
  return recipe.split(';').flatMap((part) => {
    const [, code, strokes, place] = part.split(':') as [string, string, string, string?];
    if (code === '=') return strokes.split('|').map((path) => simplify(flatten(path)));
    const [scaleX, scaleY, shiftX, shiftY] = place!.split(',').map(Number) as [number, number, number, number];
    const paths = pathsOf(code);
    return numbers(strokes).map((number) => {
      const path = paths[number - 1];
      if (!path) throw new Error(`KanjiVG's ${code} has no stroke ${number}, needed for ${part}`);
      return simplify(flatten(path, (x, y) => [scaleX * x + shiftX, scaleY * y + shiftY]));
    });
  });
}

const kanji: Record<string, number[][]> = {};
for (const name of readdirSync(input).sort()) {
  // Names are code points, such as 0fa45.svg. Skip variants, such as 04e9c-Kaisho.svg.
  const code = /^([0-9a-f]+)\.svg$/.exec(name)?.[1];
  const character = code && String.fromCodePoint(parseInt(code, 16));
  if (!character || !/\p{Script=Han}/u.test(character)) continue;
  kanji[character] = pathsOf(code).map((path) => simplify(flatten(path)));
}
const drawn = Object.keys(kanji).length;
if (!drawn) throw new Error(`No kanji found in ${input}`);

const dataFolder = new URL('../data/', import.meta.url);
for (const line of readFileSync(new URL('rare-kanji.txt', dataFolder), 'utf8').trim().split('\n')) {
  const [character, recipe] = line.split('\t') as [string, string];
  if (kanji[character]) console.log(`KanjiVG has ${character} now, so data/rare-kanji.txt doesn't need it.`);
  else kanji[character] = assemble(recipe);
}

const source =
  'KanjiVG (http://kanjivg.tagaini.net), © Ulrich Apel, CC BY-SA 3.0, simplified. ' +
  'Kanji it lacks were put together from its strokes, following the layouts of GlyphWiki (https://glyphwiki.org).';
writeFileSync(new URL('kanji.json', dataFolder), JSON.stringify({ source, kanji }));
console.log(`Wrote ${drawn} kanji from KanjiVG and ${Object.keys(kanji).length - drawn} others.`);
console.log('Now run build-variants and build-classes.');
