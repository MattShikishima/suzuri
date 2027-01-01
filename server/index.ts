// The quiz server. With --local it runs without Discord, for testing.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { Backups } from './backups.ts';
import { Bot, DEFAULTS, formatResults, identify } from './discord.ts';
import { grade, prepare, prepareVariants, toLines, type KanjiFile, type VariantsFile } from './grade.ts';
import { mixesOf } from './mixes.ts';
import type { Deck } from './questions.ts';
import { loadReader, type ClassesFile } from './reader.ts';
import { ANSWERS, LOCAL_KEY, Store, WRITING } from './store.ts';
import { startWeb } from './web.ts';

const local = process.argv.includes('--local');
// The tunnel points at 5173. Local mode lets anyone in, so it stays off that port.
const port = Number(process.env.PORT || (local ? 5174 : 5173));
const host = process.env.HOST || 'localhost';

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
  .sort((a, b) => isUsual(b) - isUsual(a) || a.source.localeCompare(b.source, 'ja'));
if (!decks.length) fail('There are no questions in data/decks. See "Import questions" in README.md.');
const mixes = mixesOf(decks);
/** The usual deck first. Mixes come next, as /kakitori can only list 25 names at once. */
const names = [decks[0]!.name, ...mixes.keys(), ...decks.slice(1).map((deck) => deck.name)];
const decksOf = new Map([...mixes, ...decks.map((deck): [string, Deck[]] => [deck.name, [deck]])]);
/** With --local, the deck to use can follow it. */
const usual = { ...DEFAULTS, deck: (local && process.argv[3]) || names[0]! };
if (!decksOf.has(usual.deck)) fail(`There is no deck "${usual.deck}". Choose from: ${names.join(', ')}`);
const known = prepare(file);
const read =
  (await loadReader(
    new URL('../data/model/', import.meta.url),
    load<ClassesFile>('classes.json', 'Run: npm run build-classes'),
  )) ?? fail('The network that reads handwriting is missing or too old. Run: npm run get-model');
const variants = prepareVariants(load<VariantsFile>('variants.json', 'See "Variants" in README.md.'));

const env = {
  clientId: process.env.VITE_DISCORD_CLIENT_ID ?? '',
  clientSecret: process.env.DISCORD_CLIENT_SECRET ?? '',
  token: process.env.DISCORD_TOKEN ?? '',
  storeKey: process.env.STORE_KEY ?? '',
};
if (!local) {
  const names = {
    clientId: 'VITE_DISCORD_CLIENT_ID',
    clientSecret: 'DISCORD_CLIENT_SECRET',
    token: 'DISCORD_TOKEN',
    storeKey: 'STORE_KEY',
  };
  const missing = Object.entries(names).filter(([key]) => !env[key as keyof typeof env]);
  if (missing.length) fail(`Missing from .env: ${missing.map(([, name]) => name).join(', ')}. See .env.example.`);
}

/** scripts/deploy.sh writes this file into each release. */
const versionFile = new URL('../version', import.meta.url);
const version = existsSync(versionFile) ? readFileSync(versionFile, 'utf8').trim() : 'dev';
/** systemd names a folder that stays when a new release comes. */
const lasting = process.env.STATE_DIRECTORY || fileURLToPath(new URL('../data', import.meta.url));

/** Guests are somebody else each time, so they get a file of their own. */
const storeFile = join(lasting, local ? 'local.db' : 'suzuri.db');

function openStore(path: string): Store {
  // Nobody can use /mydata there, and saved writing is for testing the grading.
  return local ? new Store(path, LOCAL_KEY, WRITING) : new Store(path, env.storeKey, ANSWERS);
}

function openBackups(): Backups {
  try {
    return new Backups(openStore(storeFile), join(lasting, 'backups'), openStore);
  } catch (error) {
    // Every answer would be lost without anyone noticing, so don't start.
    fail(`Could not open ${storeFile}: ${(error as Error).message}. See "What is saved" in README.md.`);
  }
}
const backups = openBackups();

/** What can't be saved must not disturb a quiz. */
function attempt(what: string, save: () => void): void {
  try {
    save();
  } catch (error) {
    console.error(`Could not ${what}:`, error);
  }
}

if (!local) {
  const backUp = () => attempt('back up what is saved', () => backups.daily());
  backUp();
  setInterval(backUp, 60 * 60_000).unref();
}

const bot = local
  ? null
  : new Bot(names, { current: (...place) => web.current(...place), choose: (...choice) => web.choose(...choice) }, backups);
const web = startWeb({
  site: fileURLToPath(new URL('../dist', import.meta.url)),
  names,
  usual,
  // A deck may be gone since then.
  chosen: new Map(
    [...backups.store.channels].map(([channelId, settings]) => {
      return [channelId, names.includes(settings.deck) ? settings : { ...settings, deck: usual.deck }];
    }),
  ),
  onChosen: (channelId, settings) => attempt('save the settings', () => backups.store.saveChannel(channelId, settings)),
  decks: (name) => decksOf.get(name)!,
  read: (boxes) => read(toLines(boxes)),
  grade: (boxes, readings, { answers, mistake }, shown) =>
    grade(toLines(boxes), readings, answers, known, { mistake, variants, shown: toLines(shown) }),
  strokes: (kanji) => file.kanji[kanji] ?? [],
  identify: (code, instanceId) => identify(env, code, instanceId),
  allowGuests: local,
  onAnswers: (guildId, answers) => attempt('save the answers', () => backups.store.save(guildId, answers)),
  onOver: async (channelId, summary) => {
    if (bot && channelId) await bot.postResults(channelId, summary);
    else console.log(formatResults(summary));
  },
  health: () => ({ version, bot: bot && bot.ready }),
});
web.server.on('error', (error) => fail(`Could not start on port ${port}: ${error.message}`));
web.server.listen(port, host, () => {
  console.log(`Decks: ${decks.map((deck) => `${deck.name} (${deck.questions.length})`).join(', ')}`);
  console.log(`Listening on http://${host}:${port}`);
});

let stopping = false;
/** systemd allows this 30 seconds in all. */
async function stop(): Promise<void> {
  if (stopping) return;
  stopping = true;
  console.log('Stopping. Running quizzes end now.');
  await web.stop(20_000);
  // Discord may never answer if the network is down.
  await Promise.race([bot?.stop(), sleep(3000)]);
  await backups.changing;
  process.exit(0);
}
process.on('SIGTERM', stop).on('SIGINT', stop);

await bot?.start(env.token);
