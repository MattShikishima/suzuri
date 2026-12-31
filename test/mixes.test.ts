import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mixesOf } from '../server/mixes.ts';

test('offers the mixes that at least two decks belong to', () => {
  const decks = ['国字', '四字熟語 2級', '対類', '書き取り 準1・1級', '書き取り 3級'].map((name) => ({ name, source: '', questions: [] }));
  const mixes = [...mixesOf(decks)].map(([name, parts]) => [name, parts.map((deck) => deck.name)]);
  assert.deepEqual(mixes, [
    ['1級 mix', ['国字', '対類', '書き取り 準1・1級']],
    ['準1級 mix', ['対類', '書き取り 準1・1級']],
  ]);
});
