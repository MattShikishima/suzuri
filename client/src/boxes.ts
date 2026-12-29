import type { FlatStroke } from '../../shared/protocol.ts';
import { Pad } from './pad.ts';

// Always the same to begin with, so the boxes don't give away the length.
const STARTING_BOXES = 2;
const MOST_BOXES = 5;

/** The row of writing boxes. */
export class Boxes {
  readonly #container: HTMLElement;
  #pads: Pad[] = [];
  /** The pad each stroke went to, oldest first, so Undo works across boxes. */
  #written: Pad[] = [];

  constructor(container: HTMLElement) {
    this.#container = container;
  }

  get full(): boolean {
    return this.#pads.length >= MOST_BOXES;
  }

  set enabled(enabled: boolean) {
    for (const pad of this.#pads) pad.enabled = enabled;
    this.#container.classList.toggle('locked', !enabled);
  }

  reset(): void {
    this.#container.replaceChildren();
    this.#pads = [];
    this.#written = [];
    for (let i = 0; i < STARTING_BOXES; i++) this.add();
  }

  add(): void {
    if (this.full) return;
    const number = this.#pads.length + 1;
    const box = document.createElement('div');
    box.className = 'box';
    const canvas = document.createElement('canvas');
    canvas.setAttribute('aria-label', `Writing box ${number}`);
    const erase = document.createElement('button');
    erase.type = 'button';
    erase.className = 'erase';
    erase.textContent = '×';
    erase.setAttribute('aria-label', `Clear box ${number}`);
    box.append(canvas, erase);
    this.#container.append(box);

    const pad = new Pad(canvas);
    pad.onStroke = () => this.#written.push(pad);
    erase.addEventListener('click', () => {
      pad.clear();
      this.#written = this.#written.filter((other) => other !== pad);
    });
    this.#pads.push(pad);
  }

  /** Show these strokes faintly, one kanji in each box, to write over. */
  guide(kanji: FlatStroke[][]): void {
    while (this.#pads.length < kanji.length && !this.full) this.add();
    for (const [i, pad] of this.#pads.entries()) pad.guide = kanji[i] ?? [];
  }

  undo(): void {
    this.#written.pop()?.undo();
  }

  clear(): void {
    for (const pad of this.#pads) pad.clear();
    this.#written = [];
  }

  /** The strokes in each box that has any. */
  read(): FlatStroke[][] {
    const round = (value: number) => Math.round(value * 10_000) / 10_000;
    return this.#pads
      .filter((pad) => pad.strokes.length)
      .map((pad) => pad.strokes.map((stroke) => stroke.flatMap((p) => [round(p.x), round(p.y)])));
  }
}
