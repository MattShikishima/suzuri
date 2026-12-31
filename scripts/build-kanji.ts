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

const svgOf = (code: string) => readFileSync(join(input!, `${code.padStart(5, '0')}.svg`), 'utf8');

/** The paths in the file of a code point, such as 51ac for 冬. */
function pathsOf(code: string): string[] {
  return [...svgOf(code).matchAll(/<path [^>]*\bd="([^"]+)"/g)].map((match) => match[1]!);
}

/**
 * Parts that are also correct with fewer strokes: KanjiVG's names for them, how many strokes
 * the full form has, and which of those may be left out, counted from 1.
 */
const SHORTER: [names: string, strokes: number, optional: number[]][] = [
  ['辶⻌', 4, [1, 2]], // 遜 with one dot
  ['者', 9, [5]], // 箸 without the dot
  ['匃匂', 5, [4]], // 葛 as in 渇
  ['艮', 7, [1, 6, 7]], // 饗 as in 郷
  ['奥奧', 13, [4]], // 襖 as in 奥
  ['黃黄', 12, [4]], // 曠 as in 横
  ['堇菫', 11, [4]], // 槿 as in 謹
  ['難', 19, [4]], // 灘 as in 難 itself
  ['艱', 17, [4]],
  ['僅', 13, [6]], // its 堇 has no name
  ['嗅', 13, [13]], // with 大 for 犬
  ['歎', 15, [4]], // as in 嘆
  ['爭争', 8, [1, 2, 3, 4]], // 瀞 as in 静
  ['郎', 10, [6]], // 榔 as in 廊
  ['林', 10, [1, 6]], // 瀝 as in 歴
  ['隆', 12, [7]], // 窿 as in 隆
];

/** The strokes of a code point that may be left out, counted from 1. */
function optionalOf(code: string): number[] {
  const found = new Set<number>();
  const open: { name?: string; before: number }[] = [];
  let count = 0;
  for (const [tag, name] of svgOf(code).matchAll(/<path |<\/g>|<g (?:[^>]*?kvg:element="([^"]+)")?[^>]*>/g)) {
    if (tag === '<path ') count++;
    else if (tag !== '</g>') open.push({ name, before: count });
    else {
      const { name, before } = open.pop()!;
      const part = SHORTER.find(([names, strokes]) => name && names.includes(name) && strokes === count - before);
      for (const stroke of part?.[2] ?? []) found.add(before + stroke);
    }
  }
  return [...found].sort((a, b) => a - b);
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

/** The same for a kanji put together from parts. */
function optionalIn(recipe: string): number[] {
  const all = recipe.split(';').flatMap((part) => {
    const [, code, strokes] = part.split(':') as [string, string, string];
    if (code === '=') return strokes.split('|').map(() => false);
    const optional = optionalOf(code);
    return numbers(strokes).map((number) => optional.includes(number));
  });
  return all.flatMap((isOptional, i) => (isOptional ? [i + 1] : []));
}

const kanji: Record<string, number[][]> = {};
/** Counted from 0, like the strokes themselves. */
const optional: Record<string, number[]> = {};
const addOptional = (character: string, strokes: number[]) => {
  if (strokes.length) optional[character] = strokes.map((stroke) => stroke - 1);
};
for (const name of readdirSync(input).sort()) {
  // Names are code points, such as 0fa45.svg. Skip variants, such as 04e9c-Kaisho.svg.
  const code = /^([0-9a-f]+)\.svg$/.exec(name)?.[1];
  const character = code && String.fromCodePoint(parseInt(code, 16));
  if (!character || !/\p{Script=Han}/u.test(character)) continue;
  kanji[character] = pathsOf(code).map((path) => simplify(flatten(path)));
  addOptional(character, optionalOf(code));
}
const drawn = Object.keys(kanji).length;
if (!drawn) throw new Error(`No kanji found in ${input}`);

const dataFolder = new URL('../data/', import.meta.url);
for (const line of readFileSync(new URL('rare-kanji.txt', dataFolder), 'utf8').trim().split('\n')) {
  const [character, recipe] = line.split('\t') as [string, string];
  if (kanji[character]) console.log(`KanjiVG has ${character} now, so data/rare-kanji.txt doesn't need it.`);
  else {
    kanji[character] = assemble(recipe);
    addOptional(character, optionalIn(recipe));
  }
}

const source =
  'KanjiVG (http://kanjivg.tagaini.net), © Ulrich Apel, CC BY-SA 3.0, simplified. ' +
  'Kanji it lacks were put together from its strokes, following the layouts of GlyphWiki (https://glyphwiki.org).';
writeFileSync(new URL('kanji.json', dataFolder), JSON.stringify({ source, kanji, optional }));
console.log(`Wrote ${drawn} kanji from KanjiVG and ${Object.keys(kanji).length - drawn} others.`);
console.log('Now run build-variants and build-classes.');
