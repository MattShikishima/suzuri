import {
  type AskedQuestion,
  describeRules,
  fits,
  type GameView,
  missedBy,
  MOST_HINTS,
  type PlayerView,
  type ToServer,
  type Writing,
} from '../../shared/protocol.ts';
import { Boxes } from './boxes.ts';
import { drawAnswer, drawWriting } from './cards.ts';
import { Chooser } from './chooser.ts';
import { Connection } from './connection.ts';
import { describeAnswers, Review, showQuestion } from './review.ts';

function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing #${id}`);
  return element as T;
}

const main = byId<HTMLButtonElement>('main');
const misses = byId<HTMLButtonElement>('misses');
const add = byId<HTMLButtonElement>('add');
const hint = byId<HTMLButtonElement>('hint');
const result = byId('result');
const clock = byId('clock');
const boxes = new Boxes(byId('boxes'));
const chooser = new Chooser(byId('settings'), (settings) => ask({ type: 'choose', settings }));
const review = new Review(byId('review'), (number) => ask({ type: 'look', number }));

let you = '';
let game: GameView | null = null;
/** What everyone submitted for the question that just ended. */
let writing: Writing[] = [];
/** Everyone's card for that question. They stay put, so no button moves away from under a pen. */
const cards = new Map<string, HTMLElement>();
/** Every question of the last quiz, once it is over. */
let asked: AskedQuestion[] | null = null;
let connected = false;
/** Whether the message on show is about the connection, not the quiz. */
let problemShown = true;
/** When the current phase ends, on this computer's clock. */
let deadline: number | null = null;
/** When the last question or quiz ended, on this computer's clock. */
let lastEnd = -Infinity;
/** The question whose time is up, though its answer isn't here yet. */
let closed = 0;
/** When something was sent that the server always answers, until any message comes. */
let waitingSince: number | null = null;
/** The server ends a question a few seconds after its time at the latest. Without any news, the connection is dead. */
const NO_NEWS = 6000;
/** Next and Play again can't be pressed for this long after a question or the quiz ends. */
const BEFORE_NEXT = 1000;

const connection = new Connection(
  (message) => {
    waitingSince = null;
    if (message.type === 'welcome') {
      you = message.you;
      connected = true;
      chooser.decks = message.decks;
    } else if (message.type === 'writing') {
      writing = message.writing;
      cards.clear();
    } else if (message.type === 'review') {
      // Coming back to the same quiz must not close what is open.
      if (JSON.stringify(message.questions) !== JSON.stringify(asked)) asked = message.questions;
    } else if (message.type === 'drawings') {
      review.draw(message);
    } else if (message.type === 'game') {
      show(message.game);
    } else if (message.type === 'hint') {
      if (game?.phase !== 'question' || message.number !== game.number) return;
      boxes.guide(message.boxes);
      add.disabled = boxes.full;
    } else if (message.type === 'time up') {
      if (message.number !== game?.number) return;
      const canWrite = isWriting(game);
      closed = message.number;
      show({ ...game, remaining: 0 });
      connection.send({ type: 'last', number: closed, boxes: canWrite ? boxes.read() : [] });
      if (canWrite) say('Time is up…');
    } else if (message.type === 'graded' && game?.phase === 'question' && message.number === game.number) {
      boxes.describe(message.readAs, !!message.answer);
      if (message.answer) say(`Correct! ${message.answer}`, true);
      else if (closed !== game.number) say(`Not quite. I read that as ${message.readAs}.`);
    }
  },
  (problem) => {
    connected = false;
    waitingSince = null;
    main.disabled = misses.disabled = true;
    say(problem);
    problemShown = true;
  },
);

/** Send something that the server always answers. */
function ask(message: ToServer): void {
  waitingSince = performance.now();
  connection.send(message);
}

function say(message: string, correct = false): void {
  result.textContent = message;
  result.classList.toggle('correct', correct);
}

/** Whether you can still write. */
function isWriting({ phase, number, players }: GameView): boolean {
  return phase === 'question' && number !== closed && players.some(({ id, status }) => id === you && status === 'writing');
}

/** Everyone but you who has the answer. */
const othersWithAnswer = ({ players }: GameView) => players.filter(({ id, status }) => id !== you && status === 'correct');

function show(next: GameView): void {
  const previous = game;
  game = next;
  if (previous && previous.phase !== next.phase && next.phase !== 'question') lastEnd = performance.now();
  deadline = next.remaining === null ? null : performance.now() + next.remaining;
  const me = next.players.find((player) => player.id === you);
  const playing = next.phase === 'question' || next.phase === 'reveal';
  const newQuestion = previous?.number !== next.number;
  // Another quiz may count its questions from 1 again.
  if (newQuestion) closed = 0;
  const canWrite = isWriting(next);

  if (newQuestion) boxes.reset();
  // Nobody tried anything in a quiz without questions, so there is no newer list either.
  if (next.phase !== 'over' || !next.place) asked = null;
  // The list of an ended quiz can be long.
  if (previous?.phase !== next.phase) scrollTo(0, 0);
  boxes.enabled = canWrite;
  byId('boxes').hidden = next.phase !== 'question';
  for (const button of document.querySelectorAll<HTMLButtonElement>('.pen')) {
    button.disabled = !canWrite;
    button.hidden = next.phase !== 'question';
  }
  add.disabled = !canWrite || boxes.full;
  hint.disabled = !canWrite || me?.hints === MOST_HINTS;
  byId('end').hidden = !playing;
  byId('next').hidden = !next.next;
  if (next.next) byId('next').textContent = `Next quiz: ${describeRules(next.next)}`;

  byId('settings').hidden = playing;
  if (!playing) chooser.show(next.settings);
  const missed = missedBy(you, asked ?? []).length;
  misses.hidden = !missed;
  misses.textContent = `Play your misses again (${missed})`;

  showPrompt(next);
  showAnswer(next);
  showWriting(next);
  review.show(asked, next.players, you);
  showPlayers(next);
  showMainButton(next, me);
  tick();

  if (next.phase === 'question') {
    const [first] = othersWithAnswer(next);
    // Keep "Not quite" on show when only somebody else's status has changed.
    if (me?.status === 'gave up') say('Waiting for the others…');
    else if (canWrite && first && !newQuestion && previous && !othersWithAnswer(previous).length) {
      const read = boxes.unshownNotes;
      say(`${first.name} has it! ${Math.ceil(next.remaining! / 1000)} seconds left.${read && ` I read yours as ${read}.`}`);
    }
    else if (newQuestion || problemShown) {
      say(me?.status === 'correct' ? 'Correct! Waiting for the others…' : '', me?.status === 'correct');
    }
  } else if (next.phase === 'reveal') {
    if (me?.status === 'correct') say('Correct!', true);
    else say(me?.status === 'gave up' ? 'Here is the answer.' : 'Time is up.');
  } else if (next.phase === 'over') {
    const best = next.players[0]?.score ?? 0;
    const winners = next.players.filter((player) => player.score === best).map((player) => player.name);
    if (next.players.length === 1 && asked) say(`You got ${best} of ${asked.length}.`);
    else say(best ? `${winners.join(' and ')} won with ${best}.` : 'Nobody scored this time.');
  } else {
    say('Press Start when everyone is here.');
  }
  problemShown = false;
}

function showPrompt({ phase, prompt, place, settings: { misses } }: GameView): void {
  const source = [prompt && misses && `${place} of ${misses}`, prompt?.deck].filter(Boolean).join('、');
  byId('source').textContent = source;
  byId('source').hidden = !source;
  byId('choices').textContent = prompt?.choices ?? '';
  byId('choices').hidden = !prompt?.choices;
  if (prompt) showQuestion(byId('prompt'), prompt);
  else byId('prompt').textContent = phase === 'over' ? 'Quiz over' : '書き取り';
  byId('prompt').classList.toggle('long', byId('prompt').textContent!.length > 40);
}

function showAnswer({ answer }: GameView): void {
  byId('answer').hidden = !answer;
  if (!answer) return;
  byId('word').textContent = describeAnswers(answer.answers);
  byId('meaning').textContent = answer.meaning;
}

/** Once a question is over, compare everyone's writing with the answer. */
function showWriting({ answer, players, number }: GameView): void {
  const section = byId('writing');
  section.hidden = !answer;
  if (!answer) return;
  if (!cards.size) section.replaceChildren(drawAnswer(answer.models, writing.find(({ id }) => id === you)));
  for (const player of players) {
    const mine = player.id === you;
    const sent = writing.find(({ id }) => id === player.id);
    let card = cards.get(player.id);
    if (!card) {
      // What you wrote before you gave up is only shown to you.
      const shown = sent ?? { boxes: mine ? boxes.read() : [], readAs: '' };
      if (!shown.boxes.length && !player.connected) continue;
      card = drawWriting(player.name, shown, player.status === 'correct');
      if (mine) {
        const note = document.createElement('span');
        note.textContent = 'Waiting for someone to agree…';
        card.append(drawButton('合ってるはず', 'I was right', { type: 'appeal', number }), note);
      } else card.append(drawButton('認める', 'Agree', { type: 'agree', number, player: player.id }));
      section.append(card);
      cards.set(player.id, card);
    }
    const canAsk =
      player.status !== 'correct' && !player.appealed && !!sent && fits(sent.boxes, answer.answers);
    card.classList.toggle('correct', player.status === 'correct');
    card.querySelector('button')!.hidden = mine ? !canAsk : !player.appealing;
    if (mine) card.querySelector('span')!.hidden = !player.appealing;
  }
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
  // An answer sent just too late must not skip past the solution.
  const wait = phase === 'question' ? 0 : lastEnd + BEFORE_NEXT - performance.now();
  if (wait > 0) setTimeout(() => game && showMainButton(game, game.players.find(({ id }) => id === you)), wait);
  // Nor may a stroke end up on this one, which appears where the boxes were.
  misses.disabled = !connected || wait > 0;
  main.disabled =
    !connected || wait > 0 || (phase === 'question' && !isWriting(game!)) || (phase === 'reveal' && !!me?.ready);
}

function tick(): void {
  if (connected && waitingSince !== null && performance.now() > waitingSince + NO_NEWS) connection.restart();
  if (deadline === null) {
    clock.textContent = '';
    return;
  }
  const seconds = Math.max(0, Math.ceil((deadline - performance.now()) / 1000));
  clock.textContent = String(seconds);
  clock.classList.toggle('soon', game?.phase === 'question' && seconds <= 15);
  if (connected && performance.now() > deadline + NO_NEWS) {
    deadline = null;
    connection.restart();
  }
}
setInterval(tick, 250);

// Tell the style sheet how much height the question takes.
const question = [document.querySelector<HTMLElement>('header')!, byId('choices')];
const measure = new ResizeObserver(() => {
  const bottom = Math.max(...question.map(({ offsetTop, offsetHeight }) => offsetTop + offsetHeight));
  document.documentElement.style.setProperty('--above', `${bottom}px`);
});
for (const element of question) measure.observe(element);

function advance(): void {
  if (!game || main.disabled) return;
  if (game.phase === 'question') {
    const written = boxes.read();
    if (!written.length) return say('Write something first.');
    connection.send({ type: 'submit', number: game.number, boxes: written });
    return;
  }
  ask(game.phase === 'reveal' ? { type: 'ready', number: game.number } : { type: 'start' });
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
misses.addEventListener('click', () => ask({ type: 'misses' }));

// Writing doesn't move the keyboard focus here from Discord's own window, so take
// it. pointerup, because browsers may refuse this for a pen before it lifts.
addEventListener('pointerup', () => window.focus());

// Enter and Space always press the main button, even when another has the focus.
const pressesMain = (e: KeyboardEvent) => e.key === 'Enter' || e.key === ' ';
addEventListener('keydown', (e) => {
  if (pressesMain(e)) {
    e.preventDefault();
    if (!e.repeat) advance();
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
