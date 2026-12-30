import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseNote, withIds } from '../scripts/parse-note.ts';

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
  assert.deepEqual(parse({ Shinjitai: '関西弁', Kanji: '辯', Notes: 'x' }), {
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

const writing = {
  Kanji: '調べる',
  Kana: 'しらべる',
  SentenceFront: '<div>意味を&nbsp;</div><div>辞書で<u>しらべましょう</u>。</div>',
  SentenceBack: '<div>意味を&nbsp;</div><div>辞書で<u>調べましょう</u>。</div>',
  Meaning: 'to examine&nbsp;<br>one&#x27;s work',
};

test('asks for the kanji of an underlined word', () => {
  assert.deepEqual(parse(writing), {
    before: '意味を\u3000辞書で',
    reading: 'しら',
    after: 'べましょう。',
    answers: ['調'],
    meaning: "調べる（しらべる）\nto examine\none's work",
  });
  const polite = { Kanji: 'お世話', Kana: 'おせわ', SentenceFront: '<u>おせわ</u>になる', SentenceBack: '<u>お世話</u>になる' };
  assert.deepEqual([parse(polite)!.before, parse(polite)!.reading, parse(polite)!.answers], ['お', 'せわ', ['世話']]);
});

test('accepts other spellings of the same word', () => {
  const answers = (reading: string, rest: string) => {
    const [front, back] = [`<u>${reading}${rest}</u>`, `<u>覚${rest}</u>`];
    return parse({ Kanji: `覚${rest}`, Kana: reading + rest, SentenceFront: front, SentenceBack: back })!.answers;
  };
  assert.deepEqual(answers('おぼ', 'える'), ['覚', '憶']);
  assert.deepEqual(answers('さ', 'ます'), ['覚', '醒']);
});

test('uses the dictionary form when the back has no underline', () => {
  const question = parse({ ...writing, SentenceFront: 'よく<u>しらべて</u>', SentenceBack: 'よく調べて' })!;
  assert.deepEqual([question.before, question.reading, question.after], ['よく', 'しら', 'べて']);
  assert.equal(parse({ ...writing, SentenceFront: '<u>さがして</u>', SentenceBack: '調べて' }), null, 'another word');
});

test('shows what tells a word from others that sound the same', () => {
  const aunt = { Kanji: '伯母', Kana: 'おば', SentenceFront: '<u>おば</u>', SentenceBack: '<u>伯母</u>' };
  assert.equal(parse({ ...aunt, Disambiguation: '父母の姉<br>' })!.choices, '父〇の姉');
  assert.equal(parse({ ...aunt, Disambiguation: 'x叔' })!.choices, '×叔');
  assert.equal(parse(aunt)!.choices, undefined);
});

test('rejects a word that a row of boxes or the sentence spoils', () => {
  const reject = (fields: Record<string, string>, reason: string) => assert.equal(parse({ ...writing, ...fields }), null, reason);
  reject({ Kanji: '繰り返す', SentenceFront: '<u>くりかえす</u>', SentenceBack: '<u>繰り返す</u>' }, 'kana between the kanji');
  reject({ SentenceFront: '<u>しらべ</u>て調査', SentenceBack: '<u>調べ</u>て調査' }, 'the answer is in the sentence');
  reject({ SentenceBack: '辞書で<u>比べましょう</u>。' }, 'the back has another word');
  const animal = { Kanji: '生き物', Kana: 'いきもの', SentenceFront: '<u>いきもの</u>', SentenceBack: '<u>生</u>き<u>物</u>' };
  reject(animal, 'kana between the kanji, which are underlined one by one');
  reject({ SentenceFront: '<u>しらべた</u>。', SentenceBack: '<u>調</u>べた。' }, 'the okurigana are underlined on one side');
  const come = { Kanji: '来る', Kana: 'くる', SentenceFront: '<u>くる</u>', SentenceBack: '<u>来ない</u>' };
  reject(come, 'the reading is only known for another form');
});

test('understands the ways in which notes underline a word', () => {
  const ask = (fields: Record<string, string>) => {
    const { before, reading, after, answers } = parse({ ...writing, ...fields })!;
    return [before, reading, after, answers[0]];
  };
  assert.deepEqual(
    ask({ SentenceFront: 'よく<u>しら</u><u>べて</u>', SentenceBack: 'よく<u>調べて</u>' }),
    ['よく', 'しら', 'べて', '調'],
    'in two parts',
  );
  assert.deepEqual(
    ask({ SentenceFront: '<u>しらべる</u>なら<u>しらべる</u>で', SentenceBack: '<u>調べる</u>なら<u>調べる</u>で' }),
    ['', 'しら', 'べるならしらべるで', '調'],
    'more than once',
  );
  assert.deepEqual(
    ask({ SentenceFront: 'よく<u>しらべて</u>', SentenceBack: 'よく<u>シラベテ</u>' }),
    ['よく', 'しら', 'べて', '調'],
    'only in kana',
  );
  assert.deepEqual(
    ask({ SentenceFront: 'よく<u>しらべる</u>ください', SentenceBack: 'よく<u>しらべて</u>ください' }),
    ['よく', 'しら', 'べてください', '調'],
    'only in kana, and in its dictionary form on the front',
  );
  assert.deepEqual(
    ask({
      Kanji: '調<span>査</span>',
      Kana: '<span>ちょう</span>さ',
      SentenceFront: '<u>ちょうさ</u>する',
      SentenceBack: '<span style="text-align: center;"><u>調</u></span><u>査</u>する',
    }),
    ['', 'ちょうさ', 'する', '調査'],
    'with formatting in between',
  );
  assert.deepEqual(
    ask({ SentenceFront: 'よく<u style="color: red">しらべて</u>', SentenceBack: 'よく<u>調べて</u>' }),
    ['よく', 'しら', 'べて', '調'],
    'with formatting on the underline',
  );
  assert.deepEqual(
    ask({ SentenceFront: 'よく<u>しらべる</u>ください', SentenceBack: 'よく<u>調べて</u>ください' }),
    ['よく', 'しら', 'べてください', '調'],
    'in its dictionary form where that is wrong',
  );
});

test('does not accept another spelling that can be read on the screen', () => {
  const sunset = { Kanji: '夕日', Kana: 'ゆうひ', SentenceFront: '<u>ゆうひ</u>を見る', SentenceBack: '<u>夕日</u>を見る' };
  assert.deepEqual(parse(sunset)!.answers, ['夕日', '夕陽']);
  assert.deepEqual(parse({ ...sunset, Disambiguation: '×夕陽丘' })!.answers, ['夕日']);
  assert.deepEqual(parse({ ...sunset, SentenceFront: '<u>ゆうひ</u>と夕陽' })!.answers, ['夕日']);
});

test('hides the answer where the sentence repeats it, and footnotes', () => {
  const crab = { Kanji: '沢蟹', Kana: 'さわがに', SentenceFront: '<u>さわがに</u>[注 1]は沢蟹科[2]の[一]種', SentenceBack: '<u>沢蟹</u>は沢蟹科の[一]種' };
  assert.equal(parse(crab)!.after, 'は〇〇科の[一]種');
});

test('shortens what nobody could read in time', () => {
  const ask = (before: string, after: string) => {
    const question = parse({ ...writing, SentenceFront: `${before}<u>しらべ</u>${after}`, SentenceBack: `${before}<u>調べ</u>${after}` })!;
    return [question.before, question.after];
  };
  const [long, short] = ['あ'.repeat(60), 'い'.repeat(20)];
  assert.deepEqual(ask(`${short}。`, `る。${long}。`), [`${short}。`, `べる。${long}。`], 'just short enough');
  assert.deepEqual(ask(`${long}。${short}、`, `る。${long}。`), [`${short}、`, `べる。${long}。`]);
  assert.deepEqual(ask(`${short}。${short}、`, `る。${long}。`), [`${short}。${short}、`, 'べる。']);
  assert.deepEqual(ask(`${long}。${long}！${short}、`, `る。${short}。`), [`${short}、`, `べる。${short}。`]);
  assert.deepEqual(ask(`${long}、${long}、${short}、`, `て、${long}、${long}。`), [`…${short}、`, `べて、${long}…`]);
  assert.deepEqual(ask(`${long}　${short}`, `て　${long}　${long}`), [`…${short}`, `べて　${long}…`], 'line breaks');
  assert.deepEqual(ask(long, long), [long, `べ${long}`], 'nowhere to cut');
});

test('rejects notes without a reading or an answer', () => {
  assert.equal(parse({ 問題: '読みなし', Kanji: '褌' }), null);
  assert.equal(parse({ 問題: '【フンドシ】', Kanji: '' }), null);
});

test('gives each way to ask a note an ID of its own', () => {
  const [first, second] = [parse(writing)!, parse({ 問題: '【フンドシ】', Kanji: '褌' })!];
  assert.deepEqual(withIds(7, [first, second]).map(({ id }) => id), ['7/1', '7/2']);
  assert.deepEqual(withIds(7, [first]), [{ ...first, id: '7' }]);
});
