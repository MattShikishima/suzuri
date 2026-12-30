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

/** How near the eraser must come to a stroke, in parts of the canvas. */
const ERASER_REACH = 0.025;

/** Whether a stroke passes within the eraser's reach of a point. */
function isOn(stroke: Stroke, { x, y }: { x: number; y: number }): boolean {
  return stroke.some((to, i) => {
    const from = stroke[Math.max(0, i - 1)]!;
    const [dx, dy] = [to.x - from.x, to.y - from.y];
    const along = ((x - from.x) * dx + (y - from.y) * dy) / (dx * dx + dy * dy || 1);
    const nearest = Math.min(1, Math.max(0, along));
    return Math.hypot(from.x + nearest * dx - x, from.y + nearest * dy - y) < ERASER_REACH;
  });
}

/** A square area that shows strokes. Boxes decides what is written in it. */
export class Pad {
  readonly canvas: HTMLCanvasElement;
  /** Call draw() after changing them. */
  strokes: Stroke[] = [];

  readonly #ctx: CanvasRenderingContext2D;
  #frame = 0;
  #guide: FlatStroke[] = [];

  constructor(canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('This browser has no 2D canvas');
    this.canvas = canvas;
    this.#ctx = ctx;
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    new ResizeObserver(() => this.#resize()).observe(canvas);
  }

  /** Strokes to show under the writing, in the units of KanjiVG. They are not part of it. */
  set guide(strokes: FlatStroke[]) {
    this.#guide = strokes;
    this.draw();
  }

  /** Where the pointer is, or null while the canvas is hidden and so has no size. */
  locate(e: PointerEvent): Point | null {
    const box = this.canvas.getBoundingClientRect();
    if (!box.width) return null;
    return {
      x: (e.clientX - box.left) / box.width,
      y: (e.clientY - box.top) / box.height,
      t: e.timeStamp,
      pressure: e.pressure,
    };
  }

  /** The strokes that an eraser leaves on its way from one point to another. */
  without(from: Point, to: Point): Stroke[] {
    // Close enough together that no line fits between them.
    const steps = Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / ERASER_REACH);
    const way = Array.from({ length: steps + 1 }, (_, i) => {
      const part = i / (steps || 1);
      return { x: from.x + part * (to.x - from.x), y: from.y + part * (to.y - from.y) };
    });
    return this.strokes.filter((stroke) => !way.some((point) => isOn(stroke, point)));
  }

  #resize(): void {
    const size = Math.round(this.canvas.clientWidth * devicePixelRatio);
    this.canvas.width = size;
    this.canvas.height = size;
    this.draw();
  }

  /** Show the strokes as they are now, with the next picture on the screen. */
  draw(): void {
    if (this.#frame) return;
    this.#frame = requestAnimationFrame(() => {
      this.#frame = 0;
      this.#render();
    });
  }

  #render(): void {
    const ctx = this.#ctx;
    const size = this.canvas.width;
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
        const steps = Math.max(1, Math.ceil(Math.hypot(toX - x, toY - y) / (size / 200)));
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
