// Asks you to copy rare kanji in your own hand, and saves them for the benchmark.
// Everything is accepted, so the grading can't influence how you write. Stop any
// time: kanji you have already written don't come up again.
// Usage: npm run samples
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { KanjiFile } from '../server/grade.ts';
import type { Deck } from '../server/questions.ts';
import { startWeb } from '../server/web.ts';
import { MOST_SECONDS, MOST_TO_WIN } from '../shared/protocol.ts';

const PORT = 5174;
const dataFolder = new URL('../data/', import.meta.url);
const load = <T>(name: string) => JSON.parse(readFileSync(new URL(name, dataFolder), 'utf8')) as T;
const { kanji: strokes } = load<KanjiFile>('kanji.json');

const samples = new URL('samples/own.jsonl', dataFolder);
mkdirSync(new URL('samples/', dataFolder), { recursive: true });
const saved = existsSync(samples) ? readFileSync(samples, 'utf8').split('\n').filter(Boolean) : [];
const written = new Set(saved.map((line) => (JSON.parse(line) as { kanji: string }).kanji));

/** Kanji beyond the first level of the JIS standard, mostly 漢検 1級. They are rows 48 to 84. */
const rare = new Set<string>();
const euc = new TextDecoder('euc-jp');
for (let row = 0xd0; row <= 0xf4; row++) {
  for (let cell = 0xa1; cell <= 0xfe; cell++) rare.add(euc.decode(new Uint8Array([row, cell])));
}
const decks = readdirSync(new URL('decks/', dataFolder)).map((name) => load<Deck>(`decks/${encodeURIComponent(name)}`));
const used = new Set(decks.flatMap((deck) => deck.questions.flat()).flatMap(({ answers }) => [...answers[0]!]));
const toCopy = [...used].filter((kanji) => rare.has(kanji) && strokes[kanji] && !written.has(kanji));

const { server } = startWeb({
  site: fileURLToPath(new URL('../dist', import.meta.url)),
  names: ['書き写し'],
  usual: { deck: '書き写し', points: MOST_TO_WIN, seconds: MOST_SECONDS },
  decks: (name) => {
    const questions = toCopy
      .filter((kanji) => !written.has(kanji))
      .map((kanji) => ({ before: '書き写す：', reading: kanji, after: '', answers: [kanji], meaning: '' }));
    return [{ name, questions }];
  },
  read: async () => [],
  grade: ([box], _, { answers }) => {
    appendFileSync(samples, `${JSON.stringify({ kanji: answers[0], strokes: box })}\n`);
    written.add(answers[0]!);
    return { answer: answers[0]!, readAs: answers[0]! };
  },
  strokes: (kanji) => strokes[kanji] ?? [],
  identify: async () => Promise.reject(new Error('This runs without Discord')),
  allowGuests: true,
  chosen: new Map(),
  onChosen: () => {},
  onAnswers: () => {},
  onOver: async () => console.log(`${written.size} kanji are saved in data/samples. Thank you!`),
  health: () => ({ version: 'dev', bot: null }),
});
server.listen(PORT, 'localhost', () => {
  console.log(`${toCopy.length} kanji to choose from, ${written.size} already saved.`);
  console.log(`Open http://localhost:${PORT} and write each kanji as you normally would, in the first box.`);
});
