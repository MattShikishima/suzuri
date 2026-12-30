// Turns Anki decks into questions. Anki must be running with AnkiConnect.
// This only reads from Anki.
// Usage: npm run import-anki -- "Anki deck" "name to show=another Anki deck + a third" …
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { KanjiFile } from '../server/grade.ts';
import type { Deck, Question } from '../server/questions.ts';
import { MOST_BOXES } from '../shared/protocol.ts';
import { parseNote, withIds } from './parse-note.ts';

const requests = process.argv.slice(2);
if (!requests.length) {
  console.error('Usage: npm run import-anki -- "Anki deck" "name to show=another Anki deck + a third" …');
  process.exit(1);
}

async function anki<T>(action: string, params: object): Promise<T> {
  const response = await fetch('http://127.0.0.1:8765', {
    method: 'POST',
    body: JSON.stringify({ action, version: 6, params }),
  });
  const { result, error } = (await response.json()) as { result: T; error: string | null };
  if (error) throw new Error(`AnkiConnect ${action}: ${error}`);
  return result;
}

interface Note {
  noteId: number;
  fields: Record<string, { value: string }>;
}

const dataFolder = new URL('../data/', import.meta.url);
const { kanji } = JSON.parse(
  readFileSync(new URL('kanji.json', dataFolder), 'utf8'),
) as KanjiFile;
mkdirSync(new URL('decks/', dataFolder), { recursive: true });

for (const request of requests) {
  const [, shownName, ankiDecks] = /^(?:([^=]+)=)?(.+)$/.exec(request) as unknown as [string, string | undefined, string];
  const sources = ankiDecks.split(' + ');
  const notes: Note[] = [];
  for (const source of sources) {
    const ids = await anki<number[]>('findNotes', { query: `"deck:${source}"` });
    if (!ids.length) throw new Error(`No notes found in "${source}"`);
    notes.push(...(await anki<Note[]>('notesInfo', { notes: ids })));
  }

  const questions: Deck['questions'] = [];
  const unreadable: string[] = [];
  const ungradable: string[] = [];
  const tooSimilar: string[] = [];
  const tooLong: string[] = [];
  for (const note of notes) {
    const field = (name: string) => note.fields[name]?.value ?? '';
    const parsed = parseNote(field);
    if (!parsed) {
      unreadable.push(field('問題') || field('Sentence') || field('SentenceFront') || field('Shinjitai') || '(no question field)');
      continue;
    }
    const all = withIds(note.noteId, [parsed].flat());
    if (!all.length) {
      tooSimilar.push(field('Shinjitai'));
      continue;
    }
    if (all.every(({ answers }) => [...answers[0]!].length > MOST_BOXES)) {
      tooLong.push(all[0]!.answers[0]!);
      continue;
    }
    const canDraw = (question: Question) => [...question.answers[0]!].every((character) => kanji[character]);
    const ways = all.filter(canDraw);
    if (ways.length) questions.push(ways.length === 1 ? ways[0]! : ways);
    else ungradable.push(all.map((question) => question.answers[0]).join(''));
  }

  // "特殊::…::1 故事成語・諺" becomes "故事成語・諺".
  const name = shownName ?? sources[0]!.split('::').at(-1)!.replace(/^[0-9A-Z]+\.?\s+/, '');
  const deck: Deck = { name, source: sources[0]!, questions };
  const file = `decks/${encodeURIComponent(name.replaceAll('/', '／'))}.json`;
  writeFileSync(new URL(file, dataFolder), JSON.stringify(deck));

  console.log(`${name}: imported ${questions.length} of ${notes.length} notes.`);
  if (ungradable.length) {
    console.log(`  Skipped ${ungradable.length} with no stroke data: ${ungradable.join(' ')}`);
  }
  if (tooSimilar.length) {
    console.log(`  Skipped ${tooSimilar.length} too similar to the 新字体: ${tooSimilar.join('')}`);
  }
  if (tooLong.length) console.log(`  Skipped ${tooLong.length} with more than ${MOST_BOXES} kanji: ${tooLong.join(' ')}`);
  if (unreadable.length) console.log(`  Skipped ${unreadable.length} not understood:`, unreadable);
}
