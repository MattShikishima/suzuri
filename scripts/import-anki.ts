// Turns Anki decks into questions. Anki must be running with AnkiConnect.
// This only reads from Anki.
// Usage: npm run import-anki -- "deck name" "another deck" …
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import type { KanjiFile } from '../server/grade.ts';
import type { Deck, Question } from '../server/questions.ts';
import { parseNote } from './parse-note.ts';

const ankiDecks = process.argv.slice(2);
if (!ankiDecks.length) {
  console.error('Usage: npm run import-anki -- "deck name" "another deck" …');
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
  fields: Record<string, { value: string }>;
}

const dataFolder = new URL('../data/', import.meta.url);
const { kanji } = JSON.parse(
  readFileSync(new URL('kanji.json', dataFolder), 'utf8'),
) as KanjiFile;
mkdirSync(new URL('decks/', dataFolder), { recursive: true });

for (const ankiDeck of ankiDecks) {
  const ids = await anki<number[]>('findNotes', { query: `"deck:${ankiDeck}"` });
  if (!ids.length) throw new Error(`No notes found in "${ankiDeck}"`);
  const notes = await anki<Note[]>('notesInfo', { notes: ids });

  const questions: Question[] = [];
  const unreadable: string[] = [];
  const ungradable: string[] = [];
  for (const note of notes) {
    const field = (name: string) => note.fields[name]?.value ?? '';
    const question = parseNote(field);
    if (!question) unreadable.push(field('問題') || field('Sentence') || '(no question field)');
    else if ([...question.answers[0]!].some((character) => !kanji[character])) {
      ungradable.push(question.answers[0]!);
    } else questions.push(question);
  }

  // "特殊::…::1 故事成語・諺" becomes "故事成語・諺".
  const name = ankiDeck.split('::').at(-1)!.replace(/^[0-9A-Z]+\.?\s+/, '');
  const deck: Deck = { name, questions };
  const file = `decks/${encodeURIComponent(name.replaceAll('/', '／'))}.json`;
  writeFileSync(new URL(file, dataFolder), JSON.stringify(deck));

  console.log(`${name}: imported ${questions.length} of ${notes.length} notes.`);
  if (ungradable.length) {
    console.log(`  Skipped ${ungradable.length} with no stroke data: ${ungradable.join(' ')}`);
  }
  if (unreadable.length) console.log(`  Skipped ${unreadable.length} not understood:`, unreadable);
}
