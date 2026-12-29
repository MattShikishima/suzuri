import type { Question } from '../server/questions.ts';

const ENTITIES: Record<string, string> = { nbsp: ' ', lt: '<', gt: '>', quot: '"', amp: '&' };

function plain(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(nbsp|lt|gt|quot|amp);/g, (_, name: string) => ENTITIES[name]!)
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

/**
 * Turn a 漢字逞筆 note into a question, or null if it isn't one. The notes for
 * 故事成語・諺, 国字 and 対類 each have fields of their own.
 */
export function parseNote(field: (name: string) => string): Question | null {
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
