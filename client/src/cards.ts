// Cards with drawings: the answer, and what each player wrote.
import type { FlatStroke, Model, Writing } from '../../shared/protocol.ts';

/** The size of a kanji in KanjiVG. */
export const MODEL_SIZE = 109;

/** How fast a kanji is written when it is shown stroke by stroke, in its own units a second. */
const SPEED = 90;
/** Between two strokes, in seconds. */
const PAUSE = 0.15;
/** Dense kanji are written faster, so they take no longer than this. */
const LONGEST = 8;

/** Draw one kanji whose coordinates run from 0 to `size`. */
function drawBox(strokes: FlatStroke[], size: number): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
  svg.setAttribute('stroke-width', String(size / 31));
  for (const stroke of strokes) {
    const line = document.createElementNS('http://www.w3.org/2000/svg', 'polyline');
    line.setAttribute('points', stroke.join(' '));
    svg.append(line);
  }
  return svg;
}

/** Draw how a kanji is written, and show it stroke by stroke when it is pressed. `missing` strokes stand out. */
function drawModel({ kanji, strokes }: Model, missing: readonly number[]): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'model';
  button.title = 'Watch it being written';
  button.setAttribute('aria-label', `Watch ${kanji} being written`);
  const svg = drawBox(strokes, MODEL_SIZE);
  for (const stroke of missing) svg.children[stroke]?.classList.add('missing');
  button.append(svg);
  button.addEventListener('click', () => writeOut(svg));
  return button;
}

function writeOut(svg: SVGSVGElement): void {
  let faint = svg.querySelector('g');
  if (!faint) {
    faint = document.createElementNS('http://www.w3.org/2000/svg', 'g');
    faint.append(...[...svg.children].map((line) => line.cloneNode()));
    svg.prepend(faint);
  }
  for (const animation of svg.getAnimations({ subtree: true })) animation.cancel();
  const lines = [...svg.querySelectorAll<SVGPolylineElement>(':scope > polyline')];
  const times = lines.map((line) => PAUSE + line.getTotalLength() / SPEED);
  const scale = Math.min(1, LONGEST / times.reduce((sum, time) => sum + time, 0)) * 1000;
  let delay = 0;
  for (const [i, line] of lines.entries()) {
    // Lengths along it now run from 0 to 1.
    line.setAttribute('pathLength', '1');
    const start = { strokeDasharray: '0 2' };
    line.animate([{ ...start, opacity: 0 }, { ...start, opacity: 1, offset: 0.01 }, { strokeDasharray: '1 2', opacity: 1 }], {
      delay,
      duration: (times[i]! - PAUSE) * scale,
      fill: 'backwards',
    });
    delay += times[i]! * scale;
  }
}

/** A title and a row of drawings, each with a note below it if there is one. */
function drawCard(title: string, drawings: Element[], notes: readonly string[] = []): HTMLElement {
  const card = document.createElement('figure');
  const caption = document.createElement('figcaption');
  caption.textContent = title;
  const row = document.createElement('div');
  for (const [i, drawing] of drawings.entries()) {
    const cell = document.createElement('div');
    const note = document.createElement('p');
    note.className = 'read';
    note.textContent = notes[i] ?? '';
    cell.append(drawing, note);
    row.append(cell);
  }
  if (!drawings.length) row.textContent = 'No answer';
  card.append(caption, row);
  return card;
}

/** `mine` is what you wrote. The answer shows which strokes seem to be missing there. */
export function drawAnswer(models: Model[], mine?: Writing): HTMLElement {
  const read = [...(mine?.readAs ?? '')];
  // It may have been another word, or the 旧字体.
  const missing = (i: number) => (read[i] === models[i]!.kanji && mine?.missing?.[i]) || [];
  return drawCard('Answer', models.map((model, i) => drawModel(model, missing(i))));
}

/** What someone wrote. Below it is what the quiz read there or, if that is right, whether strokes seem to be missing. */
export function drawWriting(name: string, { boxes, readAs, missing = [] }: Omit<Writing, 'id'>, isRight: boolean): HTMLElement {
  const notes = [...readAs].map((kanji, i) => {
    if (!isRight) return `read as ${kanji}`;
    const count = missing[i]?.length ?? 0;
    return count ? `${count > 1 ? `${count} strokes` : 'a stroke'} missing?` : '';
  });
  return drawCard(name, boxes.map((strokes) => drawBox(strokes, 1)), notes);
}
