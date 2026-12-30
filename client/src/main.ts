import {
  describeRules,
  fits,
  type FlatStroke,
  type GameView,
  MOST_HINTS,
  type PlayerView,
  type ToServer,
  type Writing,
} from '../../shared/protocol.ts';
import { Boxes } from './boxes.ts';
import { Connection } from './connection.ts';

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing #${id}`);
  return element as T;
}

const main = byId<HTMLButtonElement>('main');
const add = byId<HTMLButtonElement>('add');
const hint = byId<HTMLButtonElement>('hint');
const result = byId('result');
const clock = byId('clock');
const boxes = new Boxes(byId('boxes'));

let you = '';
let game: GameView | null = null;
/** What everyone submitted for the question that just ended. */
let writing: Writing[] = [];
/** Everyone's card for that question. They stay put, so no button moves away from under a pen. */
const cards = new Map<string, HTMLElement>();
let connected = false;
/** Whether the message on show is about the connection, not the quiz. */
let problemShown = true;
/** When the current phase ends, on this computer's clock. */
let deadline: number | null = null;
/** When the current phase began, on this computer's clock. */
let phaseStart = 0;

const connection = new Connection(
  (message) => {
    if (message.type === 'welcome') {
      you = message.you;
      connected = true;
    } else if (message.type === 'writing') {
      writing = message.writing;
      cards.clear();
    } else if (message.type === 'game') {
      show(message.game);
    } else if (message.type === 'hint') {
      if (game?.phase !== 'question' || message.number !== game.number) return;
      boxes.guide(message.boxes);
      add.disabled = boxes.full;
    } else if (message.type === 'graded' && game?.phase === 'question' && message.number === game.number) {
      if (message.answer) say(`Correct! ${message.answer}`, true);
      else say(`Not quite. I read that as ${message.readAs}.`);
    }
  },
  (problem) => {
    connected = false;
    main.disabled = true;
    say(problem);
    problemShown = true;
  },
);

function say(message: string, correct = false): void {
  result.textContent = message;
  result.classList.toggle('correct', correct);
}

function show(next: GameView): void {
  const previous = game;
  game = next;
  if (previous?.phase !== next.phase) phaseStart = performance.now();
  deadline = next.remaining === null ? null : performance.now() + next.remaining;
  const me = next.players.find((player) => player.id === you);
  const canWrite = next.phase === 'question' && me?.status === 'writing';
  const playing = next.phase === 'question' || next.phase === 'reveal';
  const newQuestion = previous?.number !== next.number;

  if (newQuestion) boxes.reset();
  // The boxes come back when the quiz is over, with only what the player wrote.
  if (next.phase !== 'question') boxes.guide([]);
  boxes.enabled = canWrite;
  for (const button of document.querySelectorAll<HTMLButtonElement>('.pen')) {
    button.disabled = !canWrite;
    button.hidden = next.phase === 'reveal';
  }
  add.disabled = !canWrite || boxes.full;
  hint.disabled = !canWrite || me.hints === MOST_HINTS;
  byId('end').hidden = !playing;
  byId('next').hidden = !next.next;
  if (next.next) byId('next').textContent = `Next quiz: ${describeRules(next.next)}`;

  showPrompt(next);
  showAnswer(next);
  showWriting(next);
  showPlayers(next);
  showMainButton(next, me);
  tick();

  if (next.phase === 'question') {
    // Keep "Not quite" on show when only somebody else's status has changed.
    if (me?.status === 'gave up') say('Waiting for the others…');
    else if (newQuestion || problemShown) {
      say(me?.status === 'correct' ? 'Correct! Waiting for the others…' : '', me?.status === 'correct');
    }
  } else if (next.phase === 'reveal') {
    if (me?.status === 'correct') say('Correct!', true);
    else say(me?.status === 'gave up' ? 'Here is the answer.' : 'Time is up.');
  } else if (next.phase === 'over') {
    const best = next.players[0]?.score ?? 0;
    const winners = next.players.filter((player) => player.score === best).map((player) => player.name);
    say(best ? `${winners.join(' and ')} won with ${best}.` : 'Nobody scored this time.');
  } else {
    say('Press Start when everyone is here.');
  }
  problemShown = false;
}

function showPrompt({ phase, prompt, settings }: GameView): void {
  byId('choices').textContent = prompt?.choices ?? '';
  byId('choices').hidden = !prompt?.choices;
  if (!prompt) {
    const title = phase === 'over' ? 'Quiz over' : '書き取り';
    byId('prompt').textContent = `${title}: ${describeRules(settings)}`;
    return;
  }
  const target = document.createElement('mark');
  target.textContent = prompt.reading;
  byId('prompt').replaceChildren(prompt.before, target, prompt.after);
}

function showAnswer({ answer }: GameView): void {
  byId('answer').hidden = !answer;
  if (!answer) return;
  const [word, ...others] = answer.answers;
  byId('word').textContent = others.length ? `${word}（別答: ${others.join('、')}）` : word!;
  byId('meaning').textContent = answer.meaning;
}

/** Once a question is over, compare everyone's writing with the answer. */
function showWriting({ answer, players, number }: GameView): void {
  const section = byId('writing');
  byId('boxes').hidden = !!answer;
  section.hidden = !answer;
  if (!answer) return;
  if (!cards.size) section.replaceChildren(drawCard('Answer', answer.models.map(({ strokes }) => drawBox(strokes, 109))));
  for (const player of players) {
    const mine = player.id === you;
    const submitted = writing.find(({ id }) => id === player.id)?.boxes;
    let card = cards.get(player.id);
    if (!card) {
      // Your own unfinished writing is only shown to you.
      const strokes = submitted ?? (mine ? boxes.read() : []);
      if (!strokes.length && !player.connected) continue;
      card = drawCard(player.name, strokes.map((box) => drawBox(box, 1)));
      if (mine) {
        const note = document.createElement('span');
        note.textContent = 'Waiting for someone to agree…';
        card.append(drawButton('合ってるはず', 'I was right', { type: 'appeal', number }), note);
      } else card.append(drawButton('認める', 'Agree', { type: 'agree', number, player: player.id }));
      section.append(card);
      cards.set(player.id, card);
    }
    const canAsk =
      player.status !== 'correct' && !player.appealed && !!submitted && fits(submitted, answer.answers);
    card.classList.toggle('correct', player.status === 'correct');
    card.querySelector('button')!.hidden = mine ? !canAsk : !player.appealing;
    if (mine) card.querySelector('span')!.hidden = !player.appealing;
  }
}

function drawCard(title: string, drawings: SVGSVGElement[]): HTMLElement {
  const card = document.createElement('figure');
  const caption = document.createElement('figcaption');
  caption.textContent = title;
  const row = document.createElement('div');
  if (drawings.length) row.append(...drawings);
  else row.textContent = 'No answer';
  card.append(caption, row);
  return card;
}

function drawButton(label: string, title: string, message: ToServer): HTMLButtonElement {
  const button = document.createElement('button');
  button.type = 'button';
  button.lang = 'ja';
  button.textContent = label;
  button.title = title;
  button.addEventListener('click', () => connection.send(message));
  return button;
}

function showPlayers({ phase, players }: GameView): void {
  byId('players').replaceChildren(
    ...players.map((player) => {
      const row = document.createElement('li');
      row.classList.toggle('you', player.id === you);
      row.classList.toggle('away', !player.connected);
      const cell = (name: string, text: string) => {
        const span = document.createElement('span');
        span.className = name;
        span.textContent = text;
        row.append(span);
        return span;
      };
      cell('name', player.name);
      const status = cell('status', describe(phase, player));
      status.classList.toggle('correct', phase !== 'over' && player.status === 'correct');
      cell('score', String(player.score));
      return row;
    }),
  );
}

function describe(phase: GameView['phase'], player: PlayerView): string {
  if (!player.connected) return 'away';
  if (phase !== 'question' && phase !== 'reveal') return '';
  if (player.status === 'correct') return player.hints ? 'correct, with a hint' : 'correct';
  if (phase === 'question') return player.status;
  // Their card may be out of view.
  if (player.appealing) return 'asks for the point';
  return player.ready ? 'ready' : '';
}

function showMainButton({ phase, players }: GameView, me: PlayerView | undefined): void {
  const present = players.filter((player) => player.connected);
  if (phase === 'question') main.textContent = 'Submit';
  else if (phase === 'reveal') {
    const ready = present.filter((player) => player.ready && !player.appealing).length;
    main.textContent = present.length > 1 ? `Next (${ready}/${present.length})` : 'Next';
  } else main.textContent = phase === 'over' ? 'Play again' : 'Start';
  main.disabled =
    !connected || (phase === 'question' && me?.status !== 'writing') || (phase === 'reveal' && !!me?.ready);
}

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

function tick(): void {
  if (deadline === null) {
    clock.textContent = '';
    return;
  }
  const seconds = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
  clock.textContent = String(seconds);
  clock.classList.toggle('soon', game?.phase === 'question' && seconds <= 15);
}
setInterval(tick, 250);

// Tell the style sheet how much height the question takes.
const measure = new ResizeObserver(() => {
  const { offsetTop } = document.querySelector<HTMLElement>('.writing')!;
  document.documentElement.style.setProperty('--above', `${offsetTop}px`);
});
measure.observe(document.querySelector('header')!);
measure.observe(byId('choices'));

function advance(): void {
  if (!game || main.disabled) return;
  if (game.phase === 'question') {
    const written = boxes.read();
    if (!written.length) return say('Write something first.');
    connection.send({ type: 'submit', number: game.number, boxes: written });
  } else if (game.phase === 'reveal') connection.send({ type: 'ready', number: game.number });
  else connection.send({ type: 'start' });
}

main.addEventListener('click', advance);
add.addEventListener('click', () => {
  boxes.add();
  add.disabled = boxes.full;
});
byId('undo').addEventListener('click', () => boxes.undo());
byId('clear').addEventListener('click', () => boxes.clear());
hint.addEventListener('click', () => {
  if (game) connection.send({ type: 'hint', number: game.number });
});
byId('give-up').addEventListener('click', () => {
  if (game) connection.send({ type: 'give up', number: game.number });
});
byId('end').addEventListener('click', () => connection.send({ type: 'end' }));

// Writing doesn't move the keyboard focus here from Discord's own window, so take
// it. pointerup, because browsers may refuse this for a pen before it lifts.
addEventListener('pointerup', () => window.focus());

// Enter and Space always press the main button, even when another has the focus.
const pressesMain = (e: KeyboardEvent) => e.key === 'Enter' || e.key === ' ';
addEventListener('keydown', (e) => {
  if (pressesMain(e)) {
    e.preventDefault();
    // An answer sent just too late must not skip past the solution.
    const tooSoon = game?.phase !== 'question' && performance.now() - phaseStart < 1000;
    if (!e.repeat && !tooSoon) advance();
  }
  if ((e.ctrlKey || e.metaKey) && e.key === 'z') {
    e.preventDefault();
    if (!byId<HTMLButtonElement>('undo').disabled) boxes.undo();
  }
});
addEventListener('keyup', (e) => {
  // Firefox presses a focused button when Space is released.
  if (pressesMain(e)) e.preventDefault();
});
