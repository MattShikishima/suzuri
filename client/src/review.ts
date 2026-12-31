import { type AskedQuestion, missedBy, type PlayerView, type Prompt, type ToClient } from '../../shared/protocol.ts';
import { drawAnswer, drawWriting } from './cards.ts';

/** Show a question, with the part to write marked. */
export function showQuestion(element: HTMLElement, { before, reading, after }: Prompt): void {
  const target = document.createElement('mark');
  target.textContent = reading;
  element.replaceChildren(before, target, after);
}

/** The word that was asked for, and any others that would also have been right. */
export function describeAnswers([word, ...others]: string[]): string {
  return others.length ? `${word}（別答: ${others.join('、')}）` : word!;
}

/** Every question of the quiz that has just ended. */
export class Review {
  readonly #container: HTMLElement;
  /** Ask for the drawings of a question. */
  readonly #look: (number: number) => void;
  #shown: AskedQuestion[] | null = null;
  #players: readonly PlayerView[] = [];
  #you = '';
  /** What each question shows once it is opened. */
  #contents = new Map<number, { question: AskedQuestion; row: HTMLDetailsElement; cards: HTMLElement }>();

  constructor(container: HTMLElement, look: (number: number) => void) {
    this.#container = container;
    this.#look = look;
  }

  /** Show these questions, those that `you` missed first, or nothing. */
  show(questions: AskedQuestion[] | null, players: readonly PlayerView[], you: string): void {
    this.#container.hidden = !questions;
    this.#players = players;
    this.#you = you;
    if (questions === this.#shown) {
      // Leave open what is open when somebody comes or goes. If it was opened while the connection was down, ask now.
      for (const [number, { row, cards }] of this.#contents) if (row.open && !cards.childElementCount) this.#look(number);
      return;
    }
    this.#shown = questions;
    this.#contents.clear();
    const missed = missedBy(you, questions ?? []);
    const others = questions?.filter((question) => !missed.includes(question)) ?? [];
    this.#container.replaceChildren(
      ...this.#list('Your misses', missed),
      ...this.#list(missed.length ? 'The others' : 'All questions', others),
    );
  }

  /** The drawings of a question have come. */
  draw({ number, models, writing }: Extract<ToClient, { type: 'drawings' }>): void {
    const { question, cards } = this.#contents.get(number) ?? {};
    if (!question || !cards) return;
    cards.replaceChildren(
      drawAnswer(models, writing.find(({ id }) => id === this.#you)),
      ...writing.map((written) => {
        const isRight = question.solvedBy.includes(written.id);
        const card = drawWriting(this.#name(written.id), written, isRight);
        card.classList.toggle('correct', isRight);
        return card;
      }),
    );
  }

  #name(id: string): string {
    return this.#players.find((player) => player.id === id)?.name ?? '';
  }

  #list(title: string, questions: AskedQuestion[]): HTMLElement[] {
    if (!questions.length) return [];
    const heading = document.createElement('h2');
    heading.textContent = `${title} (${questions.length})`;
    return [heading, ...questions.map((question) => this.#row(question))];
  }

  #row(question: AskedQuestion): HTMLElement {
    const { number, prompt, answers, meaning, players, solvedBy, hinted } = question;
    const make = (name: string, className: string, text = '') => {
      const element = document.createElement(name);
      element.className = className;
      element.textContent = text;
      return element;
    };
    const row = document.createElement('details');
    const summary = document.createElement('summary');
    const sentence = make('span', 'sentence');
    sentence.lang = 'ja';
    showQuestion(sentence, prompt);
    const word = make('span', 'word', answers[0]);
    word.lang = 'ja';
    const names = solvedBy.map((id) => `${this.#name(id)}${hinted.includes(id) ? ' 💡' : ''}`);
    // Someone alone knows who solved it.
    const who = players.length > 1 ? names.join(', ') || 'nobody' : '';
    summary.append(sentence, word, make('span', 'who', who));

    const cards = make('div', 'cards');
    const details = make('p', 'meaning', `${describeAnswers(answers)}\n${meaning}`);
    details.lang = 'ja';
    row.append(summary, cards, details);
    this.#contents.set(number, { question, row, cards });
    row.addEventListener('toggle', () => {
      if (row.open && !cards.childElementCount) this.#look(number);
    });
    return row;
  }
}
