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

test('reads a 国字 note', () => {
  const note = { Sentence: '【マス】で量る', Kanji: '枡', Alt: '桝', glos1: '#＝升、斗 はかる器。〈辞典〉 ★注記。' };
  assert.deepEqual(parse(note), {
    before: '',
    reading: 'マス',
    after: 'で量る',
    answers: ['枡', '桝'],
    meaning: '＝升、斗 はかる器。〈辞典〉\n★注記。',
  });
  assert.deepEqual(parse({ ...note, Alt: '魚尓 魚尔' })!.answers, ['枡'], 'parts of a character');
});

test('reads a 対類 note', () => {
  const note = { 問題: '【繫船】', 語群: 'ぎゃくと かいらん じくろ', Kanji: '解纜', glos1: '▼【繫船】ケイセン', glos2: '▼〔解纜〕カイラン ●H18', Hint: '⇔' };
  assert.deepEqual(parse(note), {
    before: '繫船の対義語：',
    reading: 'ぎゃくと・かいらん・じくろ',
    after: '',
    answers: ['解纜'],
    meaning: '▼〔解纜〕カイラン\n●H18\n▼【繫船】ケイセン',
  });
  assert.equal(parse({ ...note, Hint: '≒' })!.before, '繫船の類義語：');
  assert.equal(parse({ ...note, Hint: '' }), null);
});

test('rejects notes without a reading or an answer', () => {
  assert.equal(parse({ 問題: '読みなし', Kanji: '褌' }), null);
  assert.equal(parse({ 問題: '【フンドシ】', Kanji: '' }), null);
});
