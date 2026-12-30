import { MOST_BOXES, type FlatStroke } from '../../shared/protocol.ts';
import { Pad, type Point, type Stroke } from './pad.ts';

// Always the same to begin with, so the boxes don't give away the length.
const STARTING_BOXES = 2;
/** The palm that comes with a pen must not write. Fingers can again this long after the pen was near. */
const PEN_ONLY = 30_000;
/** What a pen's other end reports as its button. */
const ERASER = 5;
/** Small screens show one large box, and the others as small ones to choose from. style.css has the same line. */
const SMALL = matchMedia('(max-width: 44rem), (max-height: 27rem)');

interface Box {
  element: HTMLElement;
  pad: Pad;
  /** What the quiz read here. */
  note: HTMLElement;
}

/** The row of writing boxes. */
export class Boxes {
  readonly #container: HTMLElement;
  #boxes: Box[] = [];
  /** The large one on a small screen. */
  #current: Box | null = null;
  /** The strokes in each box before each change, for Undo. */
  #history: Stroke[][][] = [];
  #enabled = true;
  /** The one pointer that is writing, or erasing if it has no stroke. */
  #active: { pointerId: number; pointerType: string; box: Box; stroke: Stroke | null; last: Point } | null = null;
  /** When a pen was last near. */
  #penSeen = -Infinity;
  /** The boxes that read() last read, apart from those that have changed since. */
  #read: (Box | null)[] = [];

  constructor(container: HTMLElement) {
    this.#container = container;
    container.addEventListener('pointerdown', (e) => this.#start(e));
    container.addEventListener('pointermove', (e) => this.#move(e));
    container.addEventListener('pointerup', (e) => this.#end(e));
    // A finger can choose a box even if only the pen writes. A resting palm makes no click.
    container.addEventListener('click', (e) => {
      const box = this.#boxes.find(({ pad }) => pad.canvas === e.target);
      if (box && SMALL.matches) this.#choose(box);
    });
    container.addEventListener('pointercancel', (e) => {
      const { pointerId, pointerType } = this.#active ?? {};
      if (e.pointerId !== pointerId) return;
      this.#end(e);
      // It was the palm: a pen has come near.
      if (pointerType === 'touch') this.undo();
    });
  }

  get full(): boolean {
    return this.#boxes.length >= MOST_BOXES;
  }

  /** Turn off to keep the writing as it is. This ends a stroke that is still being written. */
  set enabled(enabled: boolean) {
    this.#enabled = enabled;
    if (!enabled) this.#active = null;
    this.#container.classList.toggle('locked', !enabled);
  }

  reset(): void {
    this.#container.replaceChildren();
    this.#active = null;
    this.#boxes = [];
    this.#history = [];
    this.#read = [];
    for (let i = 0; i < STARTING_BOXES; i++) this.add();
    this.#choose(this.#boxes[0]!);
  }

  /** Add an empty box, and make it the large one. */
  add(): void {
    if (this.full) return;
    const number = this.#boxes.length + 1;
    const element = document.createElement('div');
    element.className = 'box';
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-label', `Writing box ${number}`);
    const erase = document.createElement('button');
    erase.type = 'button';
    erase.className = 'erase';
    erase.textContent = '×';
    erase.setAttribute('aria-label', `Clear box ${number}`);
    const note = document.createElement('p');
    note.className = 'read';
    element.append(canvas, erase, note);
    this.#container.append(element);

    const box = { element, pad: new Pad(canvas), note };
    erase.addEventListener('click', () => this.#change([[box, []]]));
    this.#boxes.push(box);
    this.#choose(box);
  }

  /** Show these strokes faintly, one kanji in each box, to write over. */
  guide(kanji: FlatStroke[][]): void {
    const current = this.#current;
    while (this.#boxes.length < kanji.length && !this.full) this.add();
    if (current) this.#choose(current);
    for (const [i, { pad }] of this.#boxes.entries()) pad.guide = kanji[i] ?? [];
  }

  undo(): void {
    if (this.#active) return;
    const before = this.#history.pop();
    if (!before) return;
    const changed = this.#boxes.find(({ pad }, i) => pad.strokes.length !== (before[i] ?? []).length);
    if (changed) this.#choose(changed);
    this.#set(this.#boxes.map((box, i) => [box, before[i] ?? []]));
  }

  clear(): void {
    this.#change(this.#boxes.map((box) => [box, []]));
  }

  /** The strokes in each box that has any. */
  read(): FlatStroke[][] {
    const round = (value: number) => Math.round(value * 10_000) / 10_000;
    const written = this.#boxes.filter(({ pad }) => pad.strokes.length);
    this.#read = written;
    return written.map(({ pad }) => pad.strokes.map((stroke) => stroke.flatMap((p) => [round(p.x), round(p.y)])));
  }

  /** Say under each box from read() what it was read as, unless it has changed since. */
  describe(readAs: string, correct: boolean): void {
    for (const [i, kanji] of [...readAs].entries()) {
      const note = this.#read[i]?.note;
      if (!note) continue;
      note.textContent = correct ? kanji : `read as ${kanji}`;
      note.classList.toggle('correct', correct);
    }
  }

  /** What was read in the boxes that have not changed since, if the screen is too small to say so under them. */
  get unshownNotes(): string {
    return SMALL.matches ? this.#boxes.map(({ note }) => [...note.textContent!].at(-1) ?? '').join('') : '';
  }

  #choose(box: Box): void {
    this.#current = box;
    for (const { element } of this.#boxes) element.classList.toggle('current', element === box.element);
  }

  /** Put other strokes in these boxes, and let Undo bring back the old ones. */
  #change(changes: [Box, Stroke[]][]): void {
    if (this.#active || !this.#enabled) return;
    const real = changes.filter(([{ pad }, strokes]) => strokes.length !== pad.strokes.length);
    if (!real.length) return;
    this.#remember();
    this.#set(real);
  }

  #remember(): void {
    this.#history.push(this.#boxes.map(({ pad }) => [...pad.strokes]));
  }

  #set(changes: [Box, Stroke[]][]): void {
    for (const [box, strokes] of changes) {
      if (strokes.length !== box.pad.strokes.length) this.#forget(box);
      box.pad.strokes = strokes;
      box.pad.draw();
    }
  }

  /** What was read in this box no longer fits. */
  #forget(box: Box): void {
    box.note.textContent = '';
    this.#read = this.#read.map((other) => (other === box ? null : other));
  }

  #start(e: PointerEvent): void {
    if (e.pointerType === 'pen') this.#penSeen = e.timeStamp;
    const box = this.#boxes.find(({ pad }) => pad.canvas === e.target);
    // The other buttons are on the side of the pen or mouse.
    if (!box || !this.#enabled || (e.button !== 0 && e.button !== ERASER)) return;
    if (e.pointerType === 'touch' && e.timeStamp - this.#penSeen < PEN_ONLY) {
      return;
    }
    if (this.#active) {
      if (e.pointerType !== 'pen' || this.#active.pointerType !== 'touch') return;
      // The palm often lands first. Take back what it wrote.
      this.#active = null;
      this.undo();
    }
    if (SMALL.matches && box !== this.#current) return this.#choose(box);
    const point = box.pad.locate(e);
    if (!point) return;
    e.preventDefault();
    box.pad.canvas.setPointerCapture(e.pointerId);
    this.#remember();
    const stroke = e.button === ERASER ? null : [point];
    this.#active = { pointerId: e.pointerId, pointerType: e.pointerType, box, stroke, last: point };
    if (stroke) this.#set([[box, [...box.pad.strokes, stroke]]]);
    else this.#set([[box, box.pad.without(point, point)]]);
  }

  #move(e: PointerEvent): void {
    if (e.pointerType === 'pen') this.#penSeen = e.timeStamp;
    if (e.pointerId !== this.#active?.pointerId) return;
    const { stroke, box } = this.#active;
    // Tablets report faster than the screen refreshes; keep every sample.
    const samples = e.getCoalescedEvents?.() ?? [];
    for (const sample of samples.length ? samples : [e]) {
      const point = box.pad.locate(sample);
      if (!point) continue;
      if (stroke) stroke.push(point);
      else this.#set([[box, box.pad.without(this.#active.last, point)]]);
      this.#active.last = point;
    }
    box.pad.draw();
  }

  #end(e: PointerEvent): void {
    if (e.pointerId !== this.#active?.pointerId) return;
    const { stroke, box } = this.#active;
    this.#active = null;
    // An eraser that hit nothing leaves nothing to undo.
    const before = this.#history.at(-1)?.[this.#boxes.indexOf(box)];
    if (!stroke && before?.length === box.pad.strokes.length) this.#history.pop();
  }
}
