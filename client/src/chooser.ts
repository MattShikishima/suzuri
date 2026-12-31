import type { Settings } from '../../shared/protocol.ts';

const POINTS = [1, 3, 5, 10, 15, 20, 30, 50];
const SECONDS = [15, 20, 30, 45, 60, 90, 120, 300];

function drawOption(value: string, text = value): HTMLOptionElement {
  const option = document.createElement('option');
  option.value = value;
  option.textContent = text;
  return option;
}

/** Lets everyone in the canvas choose what the next quiz is about. */
export class Chooser {
  readonly #deck: HTMLSelectElement;
  readonly #points: HTMLSelectElement;
  readonly #seconds: HTMLSelectElement;

  constructor(container: HTMLElement, onChoose: (settings: Partial<Settings>) => void) {
    const [deck, points, seconds] = container.querySelectorAll('select');
    [this.#deck, this.#points, this.#seconds] = [deck!, points!, seconds!];
    // Only what has changed, so that it doesn't undo what somebody else has just chosen.
    this.#deck.addEventListener('change', () => onChoose({ deck: this.#deck.value }));
    this.#points.addEventListener('change', () => onChoose({ points: Number(this.#points.value) }));
    this.#seconds.addEventListener('change', () => onChoose({ seconds: Number(this.#seconds.value) }));
  }

  /** Decks whose names start with the same word go together. */
  set decks(names: readonly string[]) {
    const groups = new Map<string, HTMLOptGroupElement>();
    const single: HTMLOptionElement[] = [];
    for (const name of names) {
      const [first, ...rest] = name.split(' ');
      const label = name.endsWith(' mix') ? 'Mixes' : first!;
      if (!rest.length) {
        single.push(drawOption(name));
        continue;
      }
      if (!groups.has(label)) groups.set(label, Object.assign(document.createElement('optgroup'), { label }));
      groups.get(label)!.append(drawOption(name));
    }
    this.#deck.replaceChildren(...single, ...groups.values());
  }

  show({ deck, points, seconds }: Settings): void {
    this.#deck.value = deck;
    // /kakitori takes any number.
    const fill = (select: HTMLSelectElement, values: number[], value: number, unit: string) => {
      const all = [...new Set([...values, value])].sort((a, b) => a - b);
      if (select.options.length !== all.length || ![...select.options].some((option) => option.value === String(value))) {
        select.replaceChildren(...all.map((n) => drawOption(String(n), `${n} ${unit}${n === 1 ? '' : 's'}`)));
      }
      select.value = String(value);
    };
    fill(this.#points, POINTS, points, 'point');
    fill(this.#seconds, SECONDS, seconds, 'second');
  }
}
