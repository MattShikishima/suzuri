// Turns an Anki deck into questions. Anki must be running with AnkiConnect.
// This only reads from Anki.
// Usage: npm run import-anki -- "deck name"
import { readFileSync, writeFileSync } from 'node:fs';
import type { KanjiFile } from '../server/grade.ts';
import type { Question } from '../server/questions.ts';
import { parseNote } from './parse-note.ts';

const deck = process.argv[2];
if (!deck) {
  console.error('Usage: npm run import-anki -- "deck name"');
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

const ids = await anki<number[]>('findNotes', { query: `"deck:${deck}"` });
if (!ids.length) throw new Error(`No notes found in "${deck}"`);
const notes = await anki<Note[]>('notesInfo', { notes: ids });

const dataFolder = new URL('../data/', import.meta.url);
const { kanji } = JSON.parse(
  readFileSync(new URL('kanji.json', dataFolder), 'utf8'),
) as KanjiFile;

const questions: Question[] = [];
const unreadable: string[] = [];
const ungradable: string[] = [];
for (const note of notes) {
  const question = parseNote((name) => note.fields[name]?.value ?? '');
  if (!question) unreadable.push(note.fields['問題']?.value ?? '(no 問題 field)');
  else if ([...question.answers[0]!].some((character) => !kanji[character])) {
    ungradable.push(question.answers[0]!);
  } else questions.push(question);
}

writeFileSync(new URL('questions.json', dataFolder), JSON.stringify(questions));
console.log(`Imported ${questions.length} of ${notes.length} notes.`);
if (ungradable.length) {
  console.log(`Skipped ${ungradable.length} with no stroke data: ${ungradable.join(' ')}`);
}
if (unreadable.length) console.log(`Skipped ${unreadable.length} not understood:`, unreadable);
