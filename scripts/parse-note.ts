import type { Question } from '../server/questions.ts';
import { SPELLINGS } from './spellings.ts';

const ENTITIES: Record<string, string> = { nbsp: ' ', lt: '<', gt: '>', quot: '"', amp: '&', '#x27': "'" };

function plain(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(nbsp|lt|gt|quot|amp|#x27);/g, (_, name: string) => ENTITIES[name]!)
    .trim();
}

const words = (html: string) => plain(html).split(/[\s、,]+/).filter(Boolean);
const length = (word: string) => [...word].length;

/** Put the full reading, the notes and the sources on their own lines. */
function tidy(meaning: string): string {
  return plain(meaning)
    .replace(/^👉([^。\n]+。)\s*/u, '$1\n')
    .replace(/^#＝/, '＝')
    .replace(/\s*([★＊※◇●┌├└])/g, '\n$1')
    .trim();
}

const PAIRS: Record<string, string> = { '⇔': '対義語', '≒': '類義語' };

type Field = (name: string) => string;

/** A 四字熟語 note asks for either half of the word, with ten readings to choose from. */
function parseYoji(field: Field): Question[] {
  const [word, reading] = [plain(field('Kanji')), plain(field('FullReading'))];
  const halves = [plain(field('FirstHalf')), plain(field('SecondHalf'))] as const;
  const split = (whole: string) => {
    const kanji = [...whole.replace(/(.)々/gu, '$1$1')];
    const cut = length(halves[0]);
    return [kanji.slice(0, cut).join(''), kanji.slice(cut).join('')] as const;
  };
  // Variants are listed as 泰山鳴動（たいざんめいどう）. Only accept those read the same way.
  const variants = [...plain(field('Variants')).matchAll(/^(.+)（(.+)）$/gmu)]
    .filter((variant) => variant[2] === reading)
    .map((variant) => variant[1]!);
  const spellings = [word, ...variants].map(split);

  const details = { 異形: 'Variants', 出典: 'Source', 漢検級: 'KankenLevel', 類義語: 'Synonyms' };
  const meaning = [
    `${word}（${reading}）`,
    plain(field('Meaning')),
    ...Object.entries(details)
      .map(([label, name]) => [label, plain(field(name)).replaceAll('\n', '、')])
      .filter(([, text]) => text)
      .map(([label, text]) => `${label}：${text}`),
  ].join('\n');

  return ([0, 1] as const).map((hidden) => {
    const shown = hidden ? 0 : 1;
    const fitting = spellings.filter((spelling) => spelling[shown] === halves[shown]);
    return {
      before: hidden ? halves[0] : '',
      reading: '◯'.repeat(length(halves[hidden])),
      after: hidden ? '' : halves[1],
      choices: plain(field(hidden ? 'ChoicesHideBack' : 'ChoicesHideFront')),
      answers: [...new Set(fitting.map((spelling) => spelling[hidden]))],
      meaning,
    };
  });
}

/**
 * 新字体 that differ from their 旧字体 by about one stroke: a stroke more or less,
 * a line that becomes two dots, or strokes that only lean another way. In real
 * handwriting the two can't be told apart reliably.
 */
const TOO_SIMILAR = new Set(
  '奥黄横殻穀巻圏黒墨舎舗騒盗凛隷冊鋭悦税脱尚益悔海梅侮敏毎繁寛漢嘆難謹勤器虚虜戸戻涙殺' +
    '煮者著暑署緒諸猪渚都塚琢臭突類渉歩頻賓晴清精青靖徴懲徳隆晩勉免卑碑欄蘭練錬暦歴廊朗郎内致',
);

/** A 旧字体 note gives the 新字体, and asks for the older form. */
function parseKyujitai(field: Field): Question | [] | null {
  // 弁 replaced several kanji, so those notes show it in a word, such as 花弁.
  const [, before, modern, after] = /^(.*?)(弁|.$)(.*)$/su.exec(plain(field('Shinjitai')))!;
  const old = plain(field('Kanji'));
  if (length(before! + after!) && modern !== '弁') return null;
  if (length(old) !== 1) return null;
  if (old === modern || TOO_SIMILAR.has(modern!)) return [];
  return {
    before: `旧字体：${before}`,
    reading: modern!,
    after: after!,
    answers: [old],
    mistake: modern!,
    meaning: plain(field('add. Remarks')),
  };
}

/** The text before, inside and after an underline, on one line. */
function underlined(html: string): string[] {
  const text = plain(html.replace(/<\/?div>/g, '<br>').replace(/<\/?u>/g, '\0'));
  return text.replace(/\s*\n\s*/g, '\u3000').split('\0');
}

/** A 書き取り note underlines a word, in kana on the front and in kanji on the back. */
function parseWriting(field: Field): Question | null {
  const [word, reading, front, back] = [
    plain(field('Kanji')),
    plain(field('Kana')),
    underlined(field('SentenceFront')),
    underlined(field('SentenceBack')),
  ];
  if (front.length !== 3) return null;
  const [before, asked, after] = front as [string, string, string];
  // A few backs have no underline. The word itself will do, in its dictionary form.
  const [written, spoken] = back.length === 3 ? [back[1]!, asked] : [word, reading];
  const [, lead, kanji, tail] = /^(\P{Script=Han}*)(\p{Script=Han}+)(\P{Script=Han}*)$/u.exec(written) ?? [];
  if (!kanji || !spoken.startsWith(lead!) || !spoken.endsWith(tail!)) return null;
  const gap = spoken.slice(lead!.length, spoken.length - tail!.length);
  if (!gap || !asked.startsWith(lead + gap)) return null;
  // The word can be longer than what is underlined, or the other way round.
  const own = word.replace(/\P{Script=Han}/gu, '');
  if (!own || (!own.includes(kanji) && !kanji.includes(own))) return null;
  if ((before + after).includes(kanji)) return null;

  const note = plain(field('Disambiguation'))
    .replace(/^[x☓]/, '×')
    .replace(/\p{Script=Han}/gu, (character) => (kanji.includes(character) ? '〇' : character));
  return {
    before: before + lead,
    reading: gap,
    after: asked.slice(lead!.length + gap.length) + after,
    ...(note && { choices: note }),
    answers: [kanji, ...(SPELLINGS.get(`${kanji}/${gap}`) ?? [])],
    meaning: `${word}（${reading}）\n${plain(field('Meaning')).replace(/\s*\n\s*/g, '\n')}`.trim(),
  };
}

/**
 * Turn a note into a question, or into several ways to ask it. The list is empty
 * if the note isn't worth asking. Returns null for other kinds of note. Each deck
 * in the README has fields of its own.
 */
export function parseNote(field: Field): Question | Question[] | null {
  if (field('FirstHalf')) return parseYoji(field);
  if (field('Shinjitai')) return parseKyujitai(field);
  if (field('SentenceFront')) return parseWriting(field);
  const prompt = /^(.*?)【([^】]+)】(.*)$/s.exec(plain(field('問題') || field('Sentence')));
  const own = words(field('Kanji'));
  if (!prompt || !own.length) return null;
  let [, before, reading, after] = prompt as unknown as [string, string, string, string];

  // 対類: 【】 holds a word, and one of three readings is its opposite or synonym.
  const choices = words(field('語群'));
  if (choices.length) {
    const pair = PAIRS[plain(field('Hint'))];
    if (!pair) return null;
    [before, reading, after] = [`${reading}の${pair}：`, choices.join('・'), ''];
  }

  // 国字: for a character that can't be typed, Alt lists its parts, such as 金逆.
  const variants = words(field('Alt')).filter((word) => length(word) === length(own[0]!));
  return {
    before,
    reading,
    after,
    answers: [...new Set([...own, ...words(field('別答')), ...variants])],
    meaning: ['意味', 'glos2', 'glos1'].map((name) => tidy(field(name))).filter(Boolean).join('\n'),
  };
}
