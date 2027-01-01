// Measures the grading with real handwriting. Run it before and after changing the grading.
// Usage: npm run benchmark (takes 2 minutes)
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import {
  grade,
  missingStrokes,
  prepare,
  prepareVariants,
  readKanji,
  toLine,
  type KanjiFile,
  type VariantsFile,
} from '../server/grade.ts';
import type { Deck } from '../server/questions.ts';
import { loadReader, type ClassesFile } from '../server/reader.ts';
import type { Line } from '../server/recognise.ts';
import { ANSWERS, LOCAL_KEY, type Refused, Store } from '../server/store.ts';
import { joined, marked, untidy } from '../test/writing.ts';

/** One kanji somebody wrote, and which one it was meant to be. */
interface Sample {
  kanji: string;
  strokes: number[][];
}

/** One box to grade. */
interface Case {
  group: string;
  lines: Line[];
  /** The kanji that the quiz asks for. */
  kanji: string;
  mistake?: string;
}

interface Result {
  group: string;
  kanji: string;
  accepted: boolean;
  /** Other kanji that this would also pass as. */
  others: string[];
  /** The quiz would say that a stroke seems to be missing. */
  noted: boolean;
}

function groupBy<T>(items: readonly T[], key: (item: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const group = groups.get(key(item));
    if (group) group.push(item);
    else groups.set(key(item), [item]);
  }
  return groups;
}

const dataFolder = new URL('../data/', import.meta.url);
const load = <T>(name: string) => JSON.parse(readFileSync(new URL(name, dataFolder), 'utf8')) as T;
const known = prepare(load<KanjiFile>('kanji.json'));
const variants = prepareVariants(load<VariantsFile>('variants.json'));
const classes = load<ClassesFile>('classes.json');

/**
 * The Tegaki project's recordings: 50 kanji written 5 times each by a learner and
 * by a native writer, one neat sample of most kanji, and one of many Chinese
 * characters, some of which the network never saw. They are GPL, so they are
 * downloaded instead of being part of this project.
 */
async function tegaki(): Promise<Record<string, Sample[]>> {
  const saved = new URL('benchmark/tegaki.json', dataFolder);
  const samples: Record<string, Sample[]> = existsSync(saved) ? JSON.parse(readFileSync(saved, 'utf8')) : {};
  if (samples.chinese) return samples;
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
  for (const writer of ['learner', 'native']) {
    const paths = tree.map(({ path }) => path).filter((path) => path.includes(`/japanese-${writer}1/`) && path.endsWith('.xml'));
    samples[writer] = [];
    for (let i = 0; i < paths.length; i += 10) {
      for (const xml of await Promise.all(paths.slice(i, i + 10).map(raw))) samples[writer].push(...parse(xml));
    }
  }
  samples.neat = parse(await raw('tegaki-models/data/train/japanese/handwriting-ja.xml'));
  samples.chinese = parse(await raw('tegaki-models/data/train/simplified-chinese/handwriting-zh_CN.xml'));
  mkdirSync(new URL('benchmark/', dataFolder), { recursive: true });
  writeFileSync(saved, JSON.stringify(samples));
  return samples;
}

const samplesFolder = new URL('samples/', dataFolder);
const readLines = (file: URL) => readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line));

/** Your own writing, saved by scripts/collect-samples.ts. */
function own(): Sample[] {
  if (!existsSync(samplesFolder)) return [];
  return readdirSync(samplesFolder)
    .filter((name) => name.endsWith('.jsonl'))
    .flatMap((name) => readLines(new URL(name, samplesFolder)) as Sample[]);
}

/** Writing that the quiz refused until the player got the point after all: from `npm run dev`, and from the server's last backup. */
function refused(): Refused[] {
  const files = { 'local.db': LOCAL_KEY, 'backup.db': process.env.STORE_KEY ?? '' };
  return Object.entries(files).flatMap(([name, key]) => {
    const file = new URL(name, dataFolder);
    if (!existsSync(file)) return [];
    const store = new Store(fileURLToPath(file), key, ANSWERS, true);
    const words = store.refused;
    store.close();
    return words;
  });
}

/** The kanji that a question asks for in their exact form, each with its mistake. */
function exactPairs(): [kanji: string, mistake: string][] {
  const folder = new URL('decks/', dataFolder);
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((name) => name.endsWith('.json'))
    .flatMap((name) => load<Deck>(`decks/${encodeURIComponent(name)}`).questions.flat())
    .flatMap(({ answers, mistake }) => (mistake ? [...answers[0]!].map((kanji, i) => [kanji, [...mistake][i]!] as const) : []))
    .filter(([kanji, mistake]) => kanji !== mistake)
    .map(([kanji, mistake]) => [kanji, mistake]);
}

/** Kanji that differ in one stroke, or only in its length or place. */
const PAIRS =
  '未末 士土 己已巳 日曰 冑胄 璧壁 剌刺 烏鳥 季李 千干于 人入八 大太犬丈 王玉主 木本 天夭 牛午 失矢 刀力刃 問間聞 ' +
  '貝見 目自 白百 石右 待侍持 師帥 券巻 拾捨 治冶 氷永 水木 鳴嗚 遣遺 陪倍 微徴 徹撤 崇祟 萩荻 衷哀衰 孤弧狐 ' +
  '紺組 暮墓幕慕 輸輪 率卒 折析 祈折 宜宣 因困囚 幣弊 暫漸 諭論 惜借措 殻穀 壊懐 堀掘 縁緑 錦綿 戍戌戊戎 頃項 ' +
  '傅傳 專尃 欧殴 睛晴 稟凛 粟栗 臘蝋 膺贋 梁粱 籍藉 蹟積 辨辯 遂逐 鍛鍜 隋随 雎睢 飢飯 殼殻 鴬鷲';

const MISSING = 'without 3 strokes';
/** May count, but the quiz should notice. */
const ONE_MISSING = 'without 1 stroke';
const OLD = '旧字体 asked, 旧字体';
const NEW = '旧字体 asked, 新字体';
const LOOKALIKES = 'closest pairs, the other one';
/** Here the writing is wrong, so it should be refused. */
const isWrong = (group: string) => group === MISSING || group.startsWith(NEW) || group === LOOKALIKES;

async function* cases(): AsyncGenerator<Case> {
  const { neat, learner, native, chinese } = await tegaki();
  const writers = { you: own(), learner: learner!, native: native!, neat: neat!, chinese: chinese! };
  const exact = groupBy(exactPairs(), ([kanji]) => kanji);
  const mistakes = groupBy(exactPairs(), ([, mistake]) => mistake);
  let seed = 0;
  for (const [name, samples] of Object.entries(writers)) {
    for (const { kanji, strokes } of samples) {
      seed++;
      if (!strokes.length) continue;
      const lines = strokes.map(toLine);
      for (const [, mistake] of exact.get(kanji) ?? []) yield { group: `${OLD} written`, lines, kanji, mistake };
      for (const [old] of mistakes.get(kanji) ?? []) yield { group: `${NEW} written`, lines, kanji: old, mistake: kanji };
      if (!known.has(kanji)) continue;
      yield { group: name, lines, kanji };
      if (classes.kanji.includes(kanji)) yield { group: 'never seen by the network', lines, kanji };
      // A selection is enough here.
      if (samples.length > 1000 && seed % 5) continue;
      yield { group: 'strokes joined', lines: joined(lines, seed, 0.6), kanji };
      yield { group: 'two stray marks', lines: marked(lines, seed, 2), kanji };
      if (lines.length > 1) yield { group: ONE_MISSING, lines: lines.toSpliced(seed % lines.length, 1), kanji };
      if (lines.length < 8) continue;
      const from = seed % (lines.length - 2);
      yield { group: MISSING, lines: lines.toSpliced(from, 3), kanji };
    }
  }
  for (const kanji of classes.kanji) {
    yield { group: 'never seen, made untidy', lines: untidy(kanji, kanji.codePointAt(0)!, 4), kanji };
  }
  for (const [kanji, mistake] of exactPairs()) {
    for (let i = 0; i < 2; i++) {
      seed++;
      yield { group: `${OLD} made untidy`, lines: untidy(kanji, seed, 4), kanji, mistake };
      yield { group: `${NEW} made untidy`, lines: untidy(mistake, seed, 4), kanji, mistake };
    }
  }
  for (const group of PAIRS.split(' ')) {
    const all = [...group].filter((kanji) => known.has(kanji));
    for (const written of all) {
      for (const kanji of all.filter((one) => one !== written && !variants.get(written)?.includes(one))) {
        for (let i = 1; i <= 4; i++) yield { group: LOOKALIKES, lines: untidy(written, i, 4), kanji };
      }
    }
  }
}

const readerFor = async () => {
  const read = await loadReader(new URL('model/', dataFolder), classes);
  if (!read) throw new Error('Run: npm run get-model');
  return read;
};

/** Grade every so many of the cases. */
async function work({ index, count }: { index: number; count: number }): Promise<Result[]> {
  const read = await readerFor();
  const isVariant = (a: string, b: string) => a === b || !!variants.get(a)?.includes(b);
  const results: Result[] = [];
  let n = 0;
  for await (const { group, lines, kanji, mistake } of cases()) {
    if (n++ % count !== index) continue;
    const [reading] = await read([lines]);
    const right = mistake ? [kanji] : [kanji, ...(variants.get(kanji) ?? [])];
    const { accepted } = readKanji(lines, reading!, right, known, mistake);
    const noted = accepted.size > 0 && missingStrokes(kanji, accepted, lines, known).strokes.length > 0;
    const guesses = mistake || isWrong(group) || group === ONE_MISSING ? [] : reading!.closest(50);
    const others = [...readKanji(lines, reading!, guesses, known).accepted].filter((other) => !isVariant(other, kanji));
    results.push({ group, kanji, accepted: accepted.size > 0, others, noted });
  }
  return results;
}

async function main(): Promise<void> {
  await tegaki();
  const count = Math.max(1, availableParallelism() - 2);
  const parts = Array.from({ length: count }, (_, index) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { index, count } });
    return new Promise<Result[]>((resolve, reject) => worker.on('message', resolve).on('error', reject));
  });
  const groups = groupBy((await Promise.all(parts)).flat(), ({ group }) => group);
  const percent = (part: number, whole: number) => `${((100 * part) / whole).toFixed(1)}%`;

  /** The kanji in question, those that came up most first. */
  const list = (kanji: string[]) =>
    [...groupBy(kanji, (one) => one)]
      .sort((a, b) => b[1].length - a[1].length)
      .map(([one, all]) => one + (all.length > 1 ? all.length : ''))
      .slice(0, 60)
      .join(' ');
  const show = (title: string, wrong: boolean) => {
    console.log(`\n${title.padEnd(42)} boxes  ${wrong ? 'accepted' : 'refused   also accepted as another'}`);
    for (const [group, results] of groups) {
      if (isWrong(group) !== wrong || group === ONE_MISSING) continue;
      const bad = results.filter(({ accepted }) => accepted === wrong);
      const confused = results.filter(({ others }) => others.length);
      console.log(
        group.padEnd(42),
        String(results.length).padStart(5),
        percent(bad.length, results.length).padStart(9),
        wrong || group.startsWith(OLD) ? '' : percent(confused.length, results.length).padStart(22),
      );
      if (bad.length && group !== MISSING) console.log(`    ${list(bad.map(({ kanji }) => kanji))}`);
    }
  };
  show('Right, so none should be refused:', false);
  show('Wrong, so none should be accepted:', true);

  console.log(`\n${'Accepted, but "a stroke missing?"'.padEnd(42)} boxes  noted`);
  for (const [group, results] of groups) {
    if (isWrong(group)) continue;
    const accepted = results.filter((result) => result.accepted);
    const noted = accepted.filter((result) => result.noted);
    console.log(group.padEnd(42), String(accepted.length).padStart(5), percent(noted.length, accepted.length).padStart(6));
    if (noted.length && group !== ONE_MISSING) console.log(`    ${list(noted.map(({ kanji }) => kanji))}`);
  }

  const words = refused();
  if (!words.length) return;
  const read = await readerFor();
  const still: string[] = [];
  for (const { answers, mistake, boxes } of words) {
    const lines = boxes.map((box) => box.map(toLine));
    if (!grade(lines, await read(lines), answers, known, { mistake, variants }).answer) still.push(answers[0]!);
  }
  console.log(`\nonce refused by the quiz: ${words.length - still.length} of ${words.length} accepted now`);
  if (still.length) console.log(`    still refused: ${still.join('、')}`);
}

if (isMainThread) await main();
else parentPort!.postMessage(await work(workerData));
