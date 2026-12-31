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
  '奥黄横殻穀巻圏黒墨舎舗騒盗凛隷冊鋭悦税脱説閲絶姫尚益悔海梅侮敏毎繁寛漢嘆難謹勤器虚虜戸戻涙殺' +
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
    meaning: plain(field('Notes')),
  };
}

/**
 * The text before, inside and after an underline, on one line. If there are more,
 * only the first counts. The middle is missing if there is none.
 */
function underlined(html: string): [before: string, inside: string | undefined, after: string, count: number] {
  const text = plain(
    html
      .replace(/<\/?div\b[^>]*>/g, '<br>')
      .replace(/<u\s[^>]*>/g, '<u>')
      .replace(/<(?!\/?u>|br\b)[^>]*>/g, '')
      // One word can have several underlines next to each other.
      .replace(/<\/u>(\s*)<u>/g, '$1')
      .replace(/<\/?u>/g, '\0'),
  );
  const [before, inside, ...after] = text
    .replace(/\s*\n\s*/g, '\u3000')
    // Footnotes of Wikipedia, such as [1] and [注釈 1].
    .replace(/\[(?:\p{Script=Han}+ )?\d+\]/gu, '')
    .split('\0');
  return [before!, inside, after.join(''), Math.ceil(after.length / 2)];
}

/** Find the reading of the kanji in a word that has kana only around them. */
function align(written: string, spoken: string) {
  const [, lead, kanji, tail] = /^(\P{Script=Han}*)(\p{Script=Han}+)(\P{Script=Han}*)$/u.exec(written) ?? [];
  if (!kanji || !spoken.startsWith(lead!) || !spoken.endsWith(tail!)) return null;
  const gap = spoken.slice(lead!.length, spoken.length - tail!.length);
  return gap ? { lead: lead!, kanji, gap, tail: tail! } : null;
}

/** Nobody can read more than this and also write in time. */
const LONGEST = 100;

/** While it is too long, leave out sentences at the start or the end, and then parts between commas or line breaks. */
function shorten(before: string, after: string): [string, string] {
  for (const [first, last, mark] of [
    [/^[^。！？!?]*[。！？!?]+\s*(?=.)/u, /(?<=[。！？!?])[^。！？!?]+[。！？!?]*$/u, ''],
    [/^[^、，\u3000]*[、，\u3000]+(?=.)/u, /[、，\u3000]+[^、，\u3000]*$/u, '…'],
  ] as const) {
    while (length(before + after) > LONGEST) {
      const [canStart, canEnd] = [first.test(before), last.test(after)];
      if (canStart && (!canEnd || before.length > after.length)) before = mark + before.replace(first, '');
      else if (canEnd) after = after.replace(last, '') + mark;
      else break;
    }
  }
  return [before, after];
}

/** Their kanji are read in another way in other forms, such as 来ない. */
const IRREGULAR = new Set(['来/く', '得/う', '為/す']);

/** A 書き取り note underlines a word, in kana on the front and in kanji on the back. */
function parseWriting(field: Field): Question | null {
  const [word, reading] = [plain(field('Kanji')), plain(field('Kana'))];
  const [front, back] = [underlined(field('SentenceFront')), underlined(field('SentenceBack'))];
  const asked = front[1];
  // With more underlines on the back, only a part of the word would be asked for.
  if (!asked || back[3] > front[3]) return null;
  const usual = align(word, reading);

  // The back has the word as it is used here. If it is in kana there as well, the word itself will do.
  const inKanji = /\p{Script=Han}/u.test(back[1] ?? '');
  const here = inKanji ? align(back[1]!, asked) : null;
  const found = here ?? usual;
  if (!found) return null;
  const { lead, kanji, gap } = found;
  // Only the front underlines the okurigana, so they would count as a part of the reading.
  const extra = here && usual?.kanji === kanji ? gap.slice(usual.gap.length) : '';
  if (extra && back[2].startsWith(extra)) return null;
  if (!here && inKanji && IRREGULAR.has(`${kanji}/${gap}`)) return null;
  // Some fronts have the dictionary form, which doesn't fit the sentence. The back does.
  const sides = here ? [[front, gap]] : inKanji ? [[back, kanji]] : [[back, gap], [front, gap]];
  const [side, part] = (sides as [typeof front, string][]).find(([text, part]) => text[1]?.startsWith(lead + part)) ?? [];
  if (!side) return null;
  const tail = side[1]!.slice((lead + part).length);
  // It would show other kanji of the word.
  if (/\p{Script=Han}/u.test(tail)) return null;
  // The word can be longer than what is underlined, or the other way round.
  const own = word.replace(/\P{Script=Han}/gu, '');
  if (!own || (!own.includes(kanji) && !kanji.includes(own))) return null;

  let [before, after] = shorten(side[0] + lead, tail + side[2]);
  // Hide the answer where the sentence repeats it. A single kanji could be read in another way there.
  if (length(kanji) === 1 && (before + after).includes(kanji)) return null;
  [before, after] = [before, after].map((text) => text.replaceAll(kanji, '〇'.repeat(length(kanji)))) as [string, string];

  const remark = plain(field('Disambiguation'));
  const note = remark
    .replace(/(?<![^\s・、])[xX☓✕](?=\S)/gu, '×')
    // Terms such as 書換 and 新字体 are not about the answer, even if it has the same kanji.
    .replace(/書換|[新旧正俗略国]字体?|\p{Script=Han}/gu, (part) => (kanji.includes(part) ? '〇' : part));
  // Another spelling in the sentence would be a gift, and one in the note is either that or ruled out.
  const others = (SPELLINGS.get(`${kanji}/${gap}`) ?? []).filter((other) => !(before + after + remark).includes(other));
  return {
    before,
    reading: gap,
    after,
    ...(note && { choices: note }),
    answers: [kanji, ...others],
    meaning: `${word}（${reading}）\n${plain(field('Meaning')).replace(/\s*\n\s*/g, '\n')}`.trim(),
  };
}

/** Give the ways to ask a note permanent IDs. This has to happen before any of them are left out. */
export function withIds(noteId: number, ways: readonly Question[]): Question[] {
  return ways.map((question, i) => ({ id: ways.length === 1 ? `${noteId}` : `${noteId}/${i + 1}`, ...question }));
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
