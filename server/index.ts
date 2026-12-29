// The quiz server. With --local it runs without Discord, for testing.
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { FlatStroke } from '../shared/protocol.ts';
import { Bot, DEFAULTS, formatResults, identify } from './discord.ts';
import { grade, prepare, prepareVariants, toLine, type KanjiFile, type VariantsFile } from './grade.ts';
import type { Deck, Question } from './questions.ts';
import { loadReader } from './reader.ts';
import { startWeb } from './web.ts';

const local = process.argv.includes('--local');
// The tunnel points at 5173. Local mode lets anyone in, so it stays off that port.
const port = local ? 5174 : 5173;

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

function load<T>(name: string, help: string): T {
  const path = new URL(`../data/${name}`, import.meta.url);
  if (!existsSync(path)) fail(`data/${name} is missing. ${help}`);
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

const file = load<KanjiFile>('kanji.json', 'See "Stroke data" in README.md.');
const deckFolder = new URL('../data/decks/', import.meta.url);
const deckFiles = existsSync(deckFolder) ? readdirSync(deckFolder).filter((name) => name.endsWith('.json')) : [];
/** Listed first, and used when /kakitori names no deck. */
const USUAL_DECK = '故事成語・諺';
const isUsual = (deck: Deck) => Number(deck.name === USUAL_DECK);
const decks = deckFiles
  .map((name) => load<Deck>(`decks/${encodeURIComponent(name)}`, ''))
  .filter((deck) => deck.questions.length)
  .sort((a, b) => isUsual(b) - isUsual(a) || a.source.localeCompare(b.source, 'ja', { numeric: true }));
if (!decks.length) fail('There are no questions in data/decks. See "Import questions" in README.md.');
const byName = new Map(decks.map((deck) => [deck.name, deck.questions]));
const deckNames = [...byName.keys()];
/** With --local, the deck to use can follow it. */
const localDeck = process.argv[3] ?? deckNames[0]!;
if (local && !byName.has(localDeck)) fail(`There is no deck "${localDeck}". Choose from: ${deckNames.join(', ')}`);
const known = prepare(file);
const read =
  (await loadReader(new URL('../data/model/', import.meta.url))) ??
  fail('The network that reads handwriting is missing. Run: npm run get-model');
const variants = prepareVariants(load<VariantsFile>('variants.json', 'See "Variants" in README.md.'));

const env = {
  clientId: process.env.VITE_DISCORD_CLIENT_ID ?? '',
  clientSecret: process.env.DISCORD_CLIENT_SECRET ?? '',
  token: process.env.DISCORD_TOKEN ?? '',
};
if (!local) {
  const names = { clientId: 'VITE_DISCORD_CLIENT_ID', clientSecret: 'DISCORD_CLIENT_SECRET', token: 'DISCORD_TOKEN' };
  const missing = Object.entries(names).filter(([key]) => !env[key as keyof typeof env]);
  if (missing.length) fail(`Missing from .env: ${missing.map(([, name]) => name).join(', ')}. See .env.example.`);
}

/** Keep writing that was wrongly refused, for scripts/benchmark.ts. */
function saveRefused({ answers, mistake }: Question, boxes: FlatStroke[][]): void {
  try {
    const folder = new URL('../data/samples/', import.meta.url);
    mkdirSync(folder, { recursive: true });
    appendFileSync(new URL('refused.jsonl', folder), `${JSON.stringify({ answers, mistake, boxes })}\n`);
  } catch (error) {
    console.error('Could not save the refused writing:', error);
  }
}

const bot = local ? null : new Bot(deckNames);
const server = startWeb({
  site: fileURLToPath(new URL('../dist', import.meta.url)),
  questions: (deck) => byName.get(deck)!,
  read: (boxes) => read(boxes.map((box) => box.map(toLine))),
  grade: (boxes, readings, { answers, mistake }) =>
    grade(boxes.map((box) => box.map(toLine)), readings, answers, known, { mistake, variants }),
  strokes: (kanji) => file.kanji[kanji] ?? [],
  settings: (channelId) => bot?.settings(channelId) ?? { ...DEFAULTS, deck: localDeck },
  identify: (code, instanceId) => identify(env, code, instanceId),
  allowGuests: local,
  onGranted: (id, question, boxes) => {
    // Never anyone else's, as no privacy page tells them about it yet.
    if (local || id === process.env.SAVE_SAMPLES_OF) saveRefused(question, boxes);
  },
  onOver: (channelId, summary) => {
    if (bot && channelId) {
      bot.postResults(channelId, summary).catch((error) => console.error('Could not post the scores:', error));
    } else console.log(formatResults(summary));
  },
});
server.on('error', (error) => fail(`Could not start on port ${port}: ${error.message}`));
server.listen(port, 'localhost', () => {
  console.log(`Decks: ${decks.map((deck) => `${deck.name} (${deck.questions.length})`).join(', ')}`);
  console.log(`Listening on http://localhost:${port}`);
});
await bot?.start(env.token);
