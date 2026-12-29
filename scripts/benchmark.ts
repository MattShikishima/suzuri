// Measures the grading with real handwriting. Run it before and after changing the grading.
// Usage: npm run benchmark
//
// Before the network, when only shapes were compared, it refused 12.0% of what the
// learner wrote and 2.4% of the native writer's, and accepted 2.3% of the closest pairs.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { grade, prepare, prepareVariants, toLine, type KanjiFile, type VariantsFile } from '../server/grade.ts';
import { loadReader } from '../server/reader.ts';
import { distance, shape, type Line } from '../server/recognise.ts';
import { untidy } from '../test/helpers.ts';

/** One kanji somebody wrote, and which one it was meant to be. */
interface Sample {
  kanji: string;
  strokes: number[][];
}

/** A word that the quiz refused, until the player got the point after all. */
interface Refused {
  answers: string[];
  mistake?: string;
  boxes: number[][][];
}

const dataFolder = new URL('../data/', import.meta.url);
const load = <T>(name: string) => JSON.parse(readFileSync(new URL(name, dataFolder), 'utf8')) as T;
const known = prepare(load<KanjiFile>('kanji.json'));
const variants = prepareVariants(load<VariantsFile>('variants.json'));
const read = await loadReader(new URL('model/', dataFolder));
if (!read) throw new Error('Run: npm run get-model');

/**
 * The Tegaki project's recordings: 50 kanji written 5 times each by a learner and
 * by a native writer, and one neat sample of most kanji. They are GPL, so they
 * are downloaded instead of being part of this project.
 */
async function tegaki(): Promise<Record<string, Sample[]>> {
  const saved = new URL('benchmark/tegaki.json', dataFolder);
  if (existsSync(saved)) return JSON.parse(readFileSync(saved, 'utf8'));
  console.log('Downloading samples from the Tegaki project…');
  const get = async (url: string) => {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    return response;
  };
  const raw = async (path: string) =>
    (await get(`https://raw.githubusercontent.com/tegaki/tegaki/master/${path}`)).text();
  const parse = (xml: string): Sample[] =>
    [...xml.matchAll(/<utf8>(.*?)<\/utf8>([\s\S]*?)<\/character>/g)].map(([, kanji, body]) => ({
      // Some files have &#x4e00; for 一.
      kanji: kanji!.replace(/&#x(\w+);/g, (_, code) => String.fromCodePoint(parseInt(code, 16))),
      strokes: [...body!.matchAll(/<stroke>([\s\S]*?)<\/stroke>/g)]
        .map(([, stroke]) => [...stroke!.matchAll(/\b[xy]="(-?\d+)"/g)].map(([, value]) => Number(value)))
        .filter((stroke) => stroke.length),
    }));

  const listing = await get('https://api.github.com/repos/tegaki/tegaki/git/trees/master?recursive=1');
  const { tree } = (await listing.json()) as { tree: { path: string }[] };
  const samples: Record<string, Sample[]> = {
    neat: parse(await raw('tegaki-models/data/train/japanese/handwriting-ja.xml')),
  };
  for (const writer of ['learner', 'native']) {
    const paths = tree.map(({ path }) => path).filter((path) => path.includes(`/japanese-${writer}1/`) && path.endsWith('.xml'));
    samples[writer] = [];
    for (let i = 0; i < paths.length; i += 10) {
      for (const xml of await Promise.all(paths.slice(i, i + 10).map(raw))) samples[writer].push(...parse(xml));
    }
  }
  mkdirSync(new URL('benchmark/', dataFolder), { recursive: true });
  writeFileSync(saved, JSON.stringify(samples));
  return samples;
}

const REFUSED = 'refused.jsonl';
const readLines = (file: URL) => readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));

/** Your own writing, saved by scripts/collect-samples.ts. */
function own(): Sample[] {
  const folder = new URL('samples/', dataFolder);
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((name) => name.endsWith('.jsonl') && name !== REFUSED)
    .flatMap((name) => readLines(new URL(name, folder)) as Sample[]);
}

/** The rule from before the network: the shape alone, compared with every kanji. */
function shapeAccepts(lines: Line[], kanji: string): boolean {
  const drawn = shape(lines);
  const gap = Math.min(...[kanji, ...(variants.get(kanji) ?? [])].map((k) => (known.has(k) ? distance(drawn, known.get(k)!, Infinity) : Infinity)));
  let best = gap;
  for (const model of known.values()) best = Math.min(best, distance(drawn, model, best));
  return best <= 0.25 && gap <= best * 1.15;
}

/** Which of these kanji the writing would be accepted as. */
async function acceptedAs(lines: Line[], answers: string[]): Promise<string[]> {
  const readings = await read!([lines]);
  return answers.filter((kanji) => grade([lines], readings, [kanji], known, { variants }).answer);
}

/** Kanji that differ in one stroke, or only in its length or place. */
const PAIRS =
  '未末 士土 己已巳 日曰 冑胄 璧壁 剌刺 烏鳥 季李 千干于 人入八 大太犬丈 王玉主 木本 天夭 牛午 失矢 刀力刃 問間聞 ' +
  '貝見 目自 白百 石右 待侍持 師帥 券巻 拾捨 治冶 氷永 水木 鳴嗚 遣遺 陪倍 微徴 徹撤 崇祟 萩荻 衷哀衰 孤弧狐 ' +
  '紺組 暮墓幕慕 輸輪 率卒 折析 祈折 宜宣 因困囚 幣弊 暫漸 諭論 惜借措 殻穀 壊懐 堀掘 縁緑 錦綿 戍戌戊戎 頃項 ' +
  '傅傳 專尃 欧殴 睛晴 稟凛 粟栗 臘蝋 膺贋 梁粱 籍藉 蹟積 辨辯 遂逐 鍛鍜 隋随 雎睢 飢飯 殼殻 鴬鷲';

const percent = (part: number, whole: number) => `${((100 * part) / whole).toFixed(1)}%`;
const lookalikes = (kanji: string) =>
  [...known]
    .filter(([other]) => other !== kanji && !variants.get(kanji)?.includes(other))
    .map(([other, model]) => [other, distance(known.get(kanji)!, model, Infinity)] as const)
    .sort((a, b) => a[1] - b[1])
    .slice(0, 5)
    .map(([other]) => other);

const { neat, ...writers } = await tegaki();
console.log('writing      kanji  refused  lookalikes accepted');
for (const [name, all] of Object.entries({ you: own(), ...writers, neat: neat! })) {
  const samples = all.filter(({ kanji, strokes }) => known.has(kanji) && strokes.length);
  if (!samples.length) {
    console.log(`${name.padEnd(12)}  none`);
    continue;
  }
  const refused: string[] = [];
  let [confused, asked] = [0, 0];
  const near = new Map<string, string[]>();
  for (const { kanji, strokes } of samples) {
    // Finding lookalikes for thousands of kanji would take minutes.
    if (name !== 'neat' && !near.has(kanji)) near.set(kanji, lookalikes(kanji));
    const others = near.get(kanji) ?? [];
    const accepted = await acceptedAs(strokes.map(toLine), [kanji, ...others]);
    if (!accepted.includes(kanji)) refused.push(kanji);
    confused += accepted.filter((other) => other !== kanji).length;
    asked += others.length;
  }
  console.log(
    name.padEnd(12),
    String(samples.length).padStart(5),
    percent(refused.length, samples.length).padStart(8),
    (asked ? percent(confused, asked) : '').padStart(20),
  );
  if (refused.length) console.log(`  refused: ${refused.join('')}`);
  if (name === 'you') {
    const byShape = samples.filter(({ kanji, strokes }) => !shapeAccepts(strokes.map(toLine), kanji));
    console.log(`  refused before the network: ${percent(byShape.length, samples.length)} ${byShape.map((s) => s.kanji).join('')}`);
  }
}

const refusedFile = new URL(`samples/${REFUSED}`, dataFolder);
if (existsSync(refusedFile)) {
  const words = readLines(refusedFile) as Refused[];
  const still: string[] = [];
  for (const { answers, mistake, boxes } of words) {
    const lines = boxes.map((box) => box.map(toLine));
    if (!grade(lines, await read(lines), answers, known, { mistake, variants }).answer) still.push(answers[0]!);
  }
  console.log(`\nonce refused by the quiz: ${words.length - still.length} of ${words.length} accepted now`);
  if (still.length) console.log(`  still refused: ${still.join('、')}`);
}

const mixedUp = new Map<string, number>();
let tries = 0;
for (const group of PAIRS.split(' ')) {
  const kanji = [...group].filter((one) => known.has(one));
  for (const written of kanji) {
    const others = kanji.filter((one) => one !== written && !variants.get(written)?.includes(one));
    for (let seed = 1; seed <= 4; seed++) {
      tries += others.length;
      for (const answer of await acceptedAs(untidy(written, seed, 4), others)) {
        mixedUp.set(`${written} for ${answer}`, (mixedUp.get(`${written} for ${answer}`) ?? 0) + 1);
      }
    }
  }
}
const count = [...mixedUp.values()].reduce((a, b) => a + b, 0);
console.log(`\nclosest pairs, made untidy: ${count} of ${tries} accepted (${percent(count, tries)})`);
console.log(`  ${[...mixedUp].sort((a, b) => b[1] - a[1]).map(([pair, times]) => `${pair} ${times}`).join(', ')}`);
