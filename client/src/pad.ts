import type { FlatStroke } from '../../shared/protocol.ts';

/** One sample of a stroke. x and y run from 0 to 1 across the canvas. */
export interface Point {
  x: number;
  y: number;
  /** Milliseconds since the page loaded. */
  t: number;
  pressure: number;
}

export type Stroke = Point[];

/** The size of a kanji in KanjiVG. */
const MODEL_SIZE = 109;

/** A square writing area that records strokes in order. */
export class Pad {
  readonly strokes: Stroke[] = [];
  /** Called when a stroke is finished. */
  onStroke: () => void = () => {};

  readonly #canvas: HTMLCanvasElement;
  readonly #ctx: CanvasRenderingContext2D;
  #active: { pointerId: number; stroke: Stroke } | null = null;
  #enabled = true;
  #frame = 0;
  #guide: FlatStroke[] = [];

  constructor(canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This browser has no 2D canvas');
    this.#canvas = canvas;
    this.#ctx = ctx;

    canvas.addEventListener('pointerdown', (e) => this.#start(e));
    canvas.addEventListener('pointermove', (e) => this.#move(e));
    canvas.addEventListener('pointerup', (e) => this.#end(e));
    canvas.addEventListener('pointercancel', (e) => this.#end(e));
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    new ResizeObserver(() => this.#resize()).observe(canvas);
  }

  /** Turn off to keep the writing as it is. This ends a stroke that is still being written. */
  set enabled(enabled: boolean) {
    this.#enabled = enabled;
    // The pen may go on moving once the box is hidden, where its place can't be measured.
    if (!enabled) this.#finish();
  }

  /** Strokes to show under the writing, in the units of KanjiVG. They are not part of it. */
  set guide(strokes: FlatStroke[]) {
    this.#guide = strokes;
    this.#draw();
  }

  undo(): void {
    if (this.#active || !this.strokes.pop()) return;
    this.#draw();
  }

  clear(): void {
    if (this.#active) return;
    this.strokes.length = 0;
    this.#draw();
  }

  #start(e: PointerEvent): void {
    // Ignore side buttons, and a palm or second pointer during a stroke.
    if (e.button !== 0 || this.#active || !this.#enabled) return;
    e.preventDefault();
    this.#canvas.setPointerCapture(e.pointerId);
    const stroke: Stroke = [this.#point(e)];
    this.#active = { pointerId: e.pointerId, stroke };
    this.strokes.push(stroke);
    this.#draw();
  }

  #move(e: PointerEvent): void {
    if (e.pointerId !== this.#active?.pointerId) return;
    // Tablets report faster than the screen refreshes; keep every sample.
    const samples = e.getCoalescedEvents?.() ?? [];
    for (const sample of samples.length ? samples : [e]) {
      this.#active.stroke.push(this.#point(sample));
    }
    this.#draw();
  }

  #end(e: PointerEvent): void {
    if (e.pointerId === this.#active?.pointerId) this.#finish();
  }

  #finish(): void {
    if (!this.#active) return;
    this.#active = null;
    this.onStroke();
  }

  #point(e: PointerEvent): Point {
    const box = this.#canvas.getBoundingClientRect();
    return {
      x: (e.clientX - box.left) / box.width,
      y: (e.clientY - box.top) / box.height,
      t: e.timeStamp,
      pressure: e.pressure,
    };
  }

  #resize(): void {
    const size = Math.round(this.#canvas.clientWidth * devicePixelRatio);
    this.#canvas.width = size;
    this.#canvas.height = size;
    this.#draw();
  }

  #draw(): void {
    if (this.#frame) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = 0;
      this.#render();
    });
  }

  #render(): void {
    const ctx = this.#ctx;
    const size = this.#canvas.width;
    ctx.clearRect(0, 0, size, size);

    // Dashed centre lines, as on 原稿用紙 practice sheets.
    ctx.strokeStyle = '#d9b8a8';
    ctx.lineWidth = size / 400;
    ctx.setLineDash([size / 50, size / 50]);
    ctx.beginPath();
    ctx.moveTo(size / 2, 0);
    ctx.lineTo(size / 2, size);
    ctx.moveTo(0, size / 2);
    ctx.lineTo(size, size / 2);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#a9abb5';
    ctx.lineWidth = size / 31;
    const scale = size / MODEL_SIZE;
    for (const stroke of this.#guide) {
      ctx.beginPath();
      for (let i = 0; i < stroke.length; i += 2) ctx.lineTo(stroke[i]! * scale, stroke[i + 1]! * scale);
      ctx.stroke();
    }

    ctx.strokeStyle = '#1b1b1f';
    for (const points of this.strokes) {
      const first = points[0]!;
      let [x, y] = [first.x * size, first.y * size];
      let pressure = first.pressure;
      for (const point of points) {
        // Pens report sudden jumps as they land and lift. Follow the pressure
        // gradually, in short steps, so the line swells instead of stepping.
        const [toX, toY] = [point.x * size, point.y * size];
        const toPressure = pressure + (point.pressure - pressure) * 0.4;
        const length = Math.hypot(toX - x, toY - y);
        // A point outside of any size would take forever to reach.
        if (!Number.isFinite(length)) continue;
        const steps = Math.max(1, Math.ceil(length / (size / 200)));
        const [stepX, stepY] = [(toX - x) / steps, (toY - y) / steps];
        const stepPressure = (toPressure - pressure) / steps;
        for (let step = 0; step < steps; step++) {
          pressure += stepPressure;
          // A mouse always reports 0.5, which gives the normal width.
          ctx.lineWidth = (size / 40) * (0.35 + 1.3 * pressure);
          ctx.beginPath();
          ctx.moveTo(x, y);
          x += stepX;
          y += stepY;
          ctx.lineTo(x, y);
          ctx.stroke();
        }
      }
    }
  }
}
