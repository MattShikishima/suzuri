// The quiz server. With --local it runs without Discord, for testing.
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Bot, DEFAULTS, formatResults, identify } from './discord.ts';
import { grade, prepare, toLine, type KanjiFile } from './grade.ts';
import type { Question } from './questions.ts';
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
const questions = load<Question[]>('questions.json', 'See "Import questions" in README.md.');
if (!questions.length) fail('data/questions.json has no questions.');
const known = prepare(file);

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

const bot = local ? null : new Bot();
const server = startWeb({
  site: fileURLToPath(new URL('../dist', import.meta.url)),
  questions,
  grade: (boxes, answers) => grade(boxes.map((box) => box.map(toLine)), answers, known),
  strokes: (kanji) => file.kanji[kanji] ?? [],
  settings: (channelId) => bot?.settings(channelId) ?? DEFAULTS,
  identify: (code, instanceId) => identify(env, code, instanceId),
  allowGuests: local,
  onOver: (channelId, summary) => {
    if (bot && channelId) void bot.postResults(channelId, summary);
    else console.log(formatResults(summary));
  },
});
server.on('error', (error) => fail(`Could not start on port ${port}: ${error.message}`));
server.listen(port, 'localhost', () => {
  console.log(`${questions.length} questions. Listening on http://localhost:${port}`);
});
await bot?.start(env.token);
