import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseNote } from '../scripts/parse-note.ts';

const parseAll = (fields: Record<string, string>) => parseNote((name) => fields[name] ?? '');
const parse = (fields: Record<string, string>) => {
  const question = parseAll(fields);
  assert.ok(!Array.isArray(question));
  return question;
};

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

test('asks for either half of a 四字熟語', () => {
  const note = {
    Kanji: '大山鳴動',
    FirstHalf: '大山',
    SecondHalf: '鳴動',
    FullReading: 'たいざんめいどう',
    Meaning: '騒ぎの大きいこと。<br>故事から。',
    Variants: '泰山鳴動（たいざんめいどう）<br>大山鳴道（たいざんめいどう）<br>太山鳴動（おおやまめいどう）',
    KankenLevel: '３',
    Synonyms: '甲（こう）<br>乙（おつ）',
    ChoicesHideFront: 'たいざん・ぐこう',
    ChoicesHideBack: 'めいどう・いざん<br><span style="color:#888">ヒント：音</span>',
  };
  const meaning = [
    '大山鳴動（たいざんめいどう）',
    '騒ぎの大きいこと。',
    '故事から。',
    '異形：泰山鳴動（たいざんめいどう）、大山鳴道（たいざんめいどう）、太山鳴動（おおやまめいどう）',
    '漢検級：３',
    '類義語：甲（こう）、乙（おつ）',
  ].join('\n');
  assert.deepEqual(parseAll(note), [
    { before: '', reading: '◯◯', after: '鳴動', choices: 'たいざん・ぐこう', answers: ['大山', '泰山'], meaning },
    { before: '大山', reading: '◯◯', after: '', choices: 'めいどう・いざん\nヒント：音', answers: ['鳴動', '鳴道'], meaning },
  ]);
  const repeated = parseAll({
    ...note,
    Kanji: '正正堂堂',
    FirstHalf: '正正',
    SecondHalf: '堂堂',
    FullReading: 'せいせいどうどう',
    Variants: '正々堂々（せいせいどうどう）',
  });
  assert.deepEqual([repeated].flat().map((question) => question!.answers), [['正正'], ['堂堂']]);
});

test('reads a 旧字体 note', () => {
  const question = { before: '旧字体：', reading: '亜', after: '', answers: ['亞'], mistake: '亜', meaning: '' };
  assert.deepEqual(parse({ Shinjitai: '亜', Kanji: '<span lang="ko">亞</span>' }), question);
  assert.deepEqual(parse({ Shinjitai: '関西弁', Kanji: '辯', 'add. Remarks': 'x' }), {
    ...question,
    before: '旧字体：関西',
    reading: '弁',
    answers: ['辯'],
    mistake: '弁',
    meaning: 'x',
  });
  assert.equal(parse({ Shinjitai: '弁当', Kanji: '辨' })!.after, '当');
  assert.deepEqual(parseAll({ Shinjitai: '煙', Kanji: '煙' }), [], 'both forms are the same');
  assert.deepEqual(parseAll({ Shinjitai: '欄', Kanji: '\uf91d' }), [], 'only a stroke apart');
});

test('rejects notes without a reading or an answer', () => {
  assert.equal(parse({ 問題: '読みなし', Kanji: '褌' }), null);
  assert.equal(parse({ 問題: '【フンドシ】', Kanji: '' }), null);
});
