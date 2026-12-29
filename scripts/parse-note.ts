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

/** Turn a 漢字逞筆 note into a question, or null if it has no 【reading】 or answer. */
export function parseNote(field: (name: string) => string): Question | null {
  const prompt = /^(.*?)【([^】]+)】(.*)$/s.exec(plain(field('問題')));
  const own = words(field('Kanji'));
  if (!prompt || !own.length) return null;
  return {
    before: prompt[1]!,
    reading: prompt[2]!,
    after: prompt[3]!,
    answers: [...new Set([...own, ...words(field('別答'))])],
    meaning: plain(field('意味'))
      // Put the full reading, the notes (★) and the source (＊) on their own lines.
      .replace(/^👉([^。\n]+。)\s*/u, '$1\n')
      .replace(/\s*([★＊※])/g, '\n$1')
      .trim(),
  };
}
