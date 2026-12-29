import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseNote } from '../scripts/parse-note.ts';

const parse = (fields: Record<string, string>) => parseNote((name) => fields[name] ?? '');

test('reads a note', () => {
  assert.deepEqual(
    parse({
      問題: '人の【フンドシ】で&nbsp;相撲',
      Kanji: '褌',
      別答: '犢鼻褌 褌',
      意味: '👉よみかた。 意味の文。〈辞典〉 ★注記。 ＊『出典』<img src="x.svg">',
    }),
    {
      before: '人の',
      reading: 'フンドシ',
      after: 'で 相撲',
      answers: ['褌', '犢鼻褌'],
      meaning: 'よみかた。\n意味の文。〈辞典〉\n★注記。\n＊『出典』',
    },
  );
});

test('rejects notes without a reading or an answer', () => {
  assert.equal(parse({ 問題: '読みなし', Kanji: '褌' }), null);
  assert.equal(parse({ 問題: '【フンドシ】', Kanji: '' }), null);
});
