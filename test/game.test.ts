import assert from 'node:assert/strict';
import { beforeEach, mock, test } from 'node:test';
import { type FlatStroke, missedBy, type Settings, type Writing } from '../shared/protocol.ts';
import {
  AFTER_FIRST,
  type Answer,
  EMPTY_LIMIT,
  Game,
  type GameOptions,
  GRACE,
  IDLE_LIMIT,
  REVEAL,
  REVEAL_ALONE,
  type Summary,
} from '../server/game.ts';
import type { Deck } from '../server/questions.ts';

const RIGHT = [[[1]]];
const WRONG = [[[0]]];
const RIGHT_LINE = [[[1, 0, 1, 1]]];
/** Refused, but with a box for each kanji, and more detail than other players get to see. */
const REFUSED = [[[0, 0, 0.001, 0.001, 1, 1]], [[0, 1, 1, 0]]];
const settings = { deck: '諺', points: 2, seconds: 30 };
/** A game that tells nobody anything. */
const QUIET: Omit<GameOptions, 'decks'> = {
  settings: () => settings,
  grade: () => ({ answer: null, readAs: '' }),
  strokes: () => [],
  onChange: () => {},
  onTimeUp: () => {},
  onReveal: () => {},
  onAnswers: () => {},
  onOver: () => {},
  onEmpty: () => {},
};
/** A quiz with a single deck. */
const ask = (...questions: Deck['questions']) => () => [{ name: '諺', questions }];
let summaries: Summary[];
let revealed: Writing[][];
let answered: Answer[];
let emptied: number;
let game: Game;

beforeEach(() => {
  // Stops the games of earlier tests.
  mock.timers.reset();
  mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  summaries = [];
  revealed = [];
  answered = [];
  emptied = 0;
  game = new Game({
    ...QUIET,
    decks: ask({ before: '', reading: 'アイクチ', after: 'に鍔', answers: ['匕首', '合口'], meaning: '意味' }),
    grade: (boxes) => ({ answer: boxes[0]![0]![0] === 1 ? '匕首' : null, readAs: '匕育' }),
    strokes: () => [[0, 0, 1, 1]],
    // As if every page answered at once that there is nothing more.
    onTimeUp: (number) => game.finish(number),
    onReveal: (writing) => revealed.push(writing),
    onAnswers: (answers) => answered.push(...answers),
    onOver: (summary) => summaries.push(summary),
    onEmpty: () => emptied++,
  });
  game.join('a', 'Aki');
  game.join('b', 'Ben');
});

const player = (id: string) => game.view().players.find((player) => player.id === id)!;
const score = (id: string) => player(id).score;

/** How everyone did since the last time, as [player, question, outcome, tries, hints, seconds]. */
function outcomes() {
  return answered.splice(0).map(({ player, number, outcome, tries, hints, time }) => {
    return [player, number, outcome, tries, hints, time === null ? null : time / 1000];
  });
}

/** End a question that Aki was refused on and Ben gave up. */
function refuseAki(number: number): void {
  game.submit('a', number, REFUSED, []);
  game.giveUp('a', number);
  game.giveUp('b', number);
}

test('gives everyone the same question and hides the answer until it is over', () => {
  assert.equal(game.view().prompt, null);
  game.start();
  assert.equal(game.view().prompt!.reading, 'アイクチ');
  assert.equal(game.view().answer, null);
  assert.ok(!JSON.stringify(game.view()).includes('匕首'));
  mock.timers.tick(39_999);
  assert.equal(game.view().phase, 'question', 'two kanji get 40 seconds');
  mock.timers.tick(1);
  assert.equal(game.view().phase, 'reveal');
  assert.deepEqual(game.view().answer!.answers, ['匕首', '合口']);
});

test('gives 10 more seconds for each kanji after the first', () => {
  for (const [answers, expected] of [
    [['褌', '犢鼻褌'], 30_000],
    [['沈丁花', '瑞香'], 50_000],
  ] as const) {
    const timed = new Game({
      ...QUIET,
      decks: ask({ before: '', reading: '', after: '', answers: [...answers], meaning: '' }),
    });
    timed.join('a', 'Aki');
    timed.start();
    assert.equal(timed.view().remaining, expected);
  }
});

test('allows retries, and shortens the time after the first right answer', () => {
  game.start();
  assert.equal(game.submit('a', 1, WRONG, [])!.answer, null);
  assert.equal(game.submit('a', 1, RIGHT, [])!.answer, '匕首');
  assert.equal(game.submit('a', 1, RIGHT, []), null, 'no second point');
  assert.equal(score('a'), 1);
  assert.equal(game.view().remaining, AFTER_FIRST);
  mock.timers.tick(AFTER_FIRST - 1);
  assert.ok(game.submit('b', 1, RIGHT, []), 'others can still answer');
  assert.equal(score('b'), 1);
  assert.equal(game.view().phase, 'reveal', 'everyone is done');
});

test('does not lengthen the time for a late first answer', () => {
  game.start();
  mock.timers.tick(35_000);
  game.submit('a', 1, RIGHT, []);
  assert.equal(game.view().remaining, 5_000);
});

test('moves on when everyone is ready, and ignores answers to old questions', () => {
  game.start();
  game.giveUp('a', 1);
  game.giveUp('b', 1);
  game.ready('a', 1);
  assert.equal(game.view().phase, 'reveal');
  game.ready('b', 1);
  assert.equal(game.view().number, 2);
  assert.equal(game.submit('a', 1, RIGHT, []), null);
  game.giveUp('a', 1);
  assert.equal(game.view().players[0]!.status, 'writing');
});

test("shows everyone's last attempt, but only once the question is over", () => {
  game.start();
  game.submit('b', 1, WRONG, []);
  game.submit('b', 1, [[[0, 0, 0.5, 0.5]]], []);
  assert.equal(game.writing, null);
  assert.equal(revealed.length, 0);
  game.submit('a', 1, RIGHT_LINE, []);
  game.giveUp('b', 1);
  const expected = [
    { id: 'b', boxes: [[[0, 0, 0.5, 0.5]]], readAs: '匕育' },
    { id: 'a', boxes: RIGHT_LINE, readAs: '匕育' },
  ];
  assert.deepEqual(revealed, [expected]);
  assert.deepEqual(game.writing, expected, 'for anyone who joins now');
  game.ready('a', 1);
  assert.equal(revealed.length, 1, 'sent once');
  game.ready('b', 1);
  game.giveUp('a', 2);
  game.giveUp('b', 2);
  assert.deepEqual(revealed[1], [], 'nothing carried over');
});

/** A game with Aki and Ben whose pages are slow to send what was written when the time ran out. */
function startSlow() {
  const closed: number[] = [];
  const slow = new Game({
    ...QUIET,
    decks: ask({ before: '', reading: '', after: '', answers: ['一'], meaning: '' }),
    grade: (boxes) => ({ answer: boxes[0]![0]![0] === 1 ? '一' : null, readAs: '二' }),
    strokes: () => [[0, 0, 1, 1]],
    onTimeUp: (number) => closed.push(number),
  });
  slow.join('a', 'Aki');
  slow.join('b', 'Ben');
  slow.start();
  mock.timers.tick(30_000);
  return { slow, closed };
}

test('waits a moment for unsent writing when the time is up', () => {
  const { slow, closed } = startSlow();
  assert.deepEqual(closed, [1]);
  assert.deepEqual([slow.view().phase, slow.view().remaining, slow.view().answer], ['question', 0, null]);
  assert.equal(slow.hint('a', 1), null, 'nobody can write any more');
  assert.equal(slow.submit('a', 1, RIGHT, [])!.answer, '一');
  slow.finish(1);
  assert.deepEqual(slow.view().players.map(({ id, status, score }) => [id, status, score]), [['a', 'correct', 1], ['b', 'writing', 0]]);
  assert.equal(slow.view().phase, 'reveal');
  assert.equal(slow.view().remaining, REVEAL);
  slow.finish(1);
  slow.ready('a', 1);
  slow.ready('b', 1);
  slow.finish(1);
  slow.finish(2);
  assert.equal(slow.view().phase, 'question', 'only once the time is up');
});

test('does not wait for unsent writing for long, or once everyone is done', () => {
  const { slow } = startSlow();
  mock.timers.tick(GRACE - 1);
  assert.equal(slow.view().phase, 'question');
  mock.timers.tick(1);
  assert.equal(slow.view().phase, 'reveal');
  mock.timers.tick(REVEAL + 30_000);
  slow.submit('a', 2, RIGHT, []);
  slow.submit('b', 2, RIGHT, []);
  assert.equal(slow.view().phase, 'reveal');
});

test('can be ended while it waits for unsent writing', () => {
  const { slow } = startSlow();
  slow.end();
  mock.timers.tick(GRACE);
  assert.equal(slow.view().phase, 'over');
  slow.start();
  assert.equal(slow.view().remaining, 30_000);
});

test('lets someone alone take their time over the answer, until somebody comes', () => {
  game.leave('b');
  game.start();
  game.giveUp('a', 1);
  assert.equal(game.view().remaining, null);
  mock.timers.tick(REVEAL_ALONE - 1);
  assert.equal(game.view().phase, 'reveal');
  game.join('a', 'Aki');
  assert.equal(game.view().remaining, null, 'the same player again');
  game.join('b', 'Ben');
  assert.equal(game.view().remaining, REVEAL);
  mock.timers.tick(REVEAL - 1);
  game.join('c', 'Chika');
  assert.equal(game.view().remaining, 1);
  game.leave('b');
  game.leave('c');
  assert.equal(game.view().remaining, null);
  game.ready('a', 1);
  game.giveUp('a', 2);
  assert.equal(game.view().remaining, null, 'for every answer');
  mock.timers.tick(REVEAL_ALONE - 1);
  assert.equal(game.view().phase, 'reveal');
  mock.timers.tick(1);
  assert.equal(game.view().phase, 'over', 'they must have gone away');
});

test('keeps a whole refused answer when the time runs out while the player writes it again', () => {
  const word = new Game({
    ...QUIET,
    decks: ask({ before: '', reading: '', after: '', answers: ['学校'], meaning: '' }),
    grade: (boxes) => ({ answer: null, readAs: String(boxes.length) }),
  });
  word.join('a', 'Aki');
  word.join('b', 'Ben');
  word.start();
  const [half, whole, better] = [[[[1, 1]]], [[[2, 2]], [[2, 2]]], [[[3, 3]], [[3, 3]]]];
  word.submit('a', 1, whole, []);
  word.submit('a', 1, half, []);
  word.submit('b', 1, whole, []);
  mock.timers.tick(40_000);
  word.submit('a', 1, better, []);
  word.submit('b', 1, half, []);
  word.finish(1);
  assert.deepEqual(word.writing!.map(({ boxes }) => boxes), [better, whole]);
  word.appeal('b', 1);
  assert.ok(word.view().players.find(({ id }) => id === 'b')!.appealing);
});

test('ends at the winning score and reports it once', () => {
  game.start();
  for (const number of [1, 2]) {
    game.submit('b', number, RIGHT, []);
    game.giveUp('a', number);
    mock.timers.tick(REVEAL);
  }
  assert.equal(game.view().phase, 'over');
  mock.timers.tick(600_000);
  game.end();
  assert.equal(summaries.length, 1);
  assert.deepEqual(summaries[0]!.standings.map((s) => [s.id, s.score]), [['b', 2], ['a', 0]]);
  assert.deepEqual(summaries[0]!.questions.map((q) => q.solvedBy), [['b'], ['b']]);
  game.start();
  assert.equal(score('b'), 0, 'a new game starts from zero');
});

/** A game with Aki whose questions name their deck, and a way to choose another. */
function startWithDeck() {
  let deck = '諺';
  const game = new Game({
    ...QUIET,
    // Two questions each, so some of the first deck are left over.
    decks: (name) => [
      { name, questions: [1, 2].map(() => ({ before: '', reading: name, after: '', answers: ['一'], meaning: '' })) },
    ],
    settings: () => ({ ...settings, deck }),
    grade: () => ({ answer: '一', readAs: '一' }),
    onOver: (summary) => summaries.push(summary),
  });
  game.join('a', 'Aki');
  game.start();
  const choose = (name: string, by: string) => {
    deck = name;
    return game.settingsChosen(by);
  };
  return { game, choose };
}

test('uses the deck chosen for each new game', () => {
  const { game, choose } = startWithDeck();
  game.submit('a', 1, RIGHT, []);
  assert.equal(choose('国字', 'outsider')?.deck, '諺');
  let view = game.view();
  assert.deepEqual([view.prompt!.reading, view.settings.deck, view.next?.deck], ['諺', '諺', '国字'], 'no change during a game');
  game.end();
  view = game.view();
  assert.deepEqual([view.settings.deck, view.next], ['国字', null]);
  game.start();
  assert.equal(game.view().prompt!.reading, '国字');
});

test('someone in the quiz can choose another deck at once, and the scores still count', () => {
  const { game, choose } = startWithDeck();
  game.submit('a', 1, RIGHT, []);
  assert.equal(choose('国字', 'a'), null);
  assert.equal(game.view().phase, 'over');
  assert.deepEqual(summaries.map((summary) => [summary.settings.deck, summary.standings[0]!.score]), [['諺', 1]]);
  game.start();
  assert.equal(game.view().prompt!.reading, '国字');
});

test('a quiz that nobody here has taken part in gives way to a new deck', () => {
  const { game, choose } = startWithDeck();
  game.join('b', 'Ben');
  game.submit('a', 1, RIGHT, []);
  game.leave('a');
  assert.equal(choose('国字', 'outsider'), null);
  const { phase, settings: shown, players } = game.view();
  assert.deepEqual([phase, shown.deck, players.map(({ id }) => id)], ['lobby', '国字', ['b']]);
  assert.equal(summaries.length, 1);

  game.start();
  game.giveUp('b', 2);
  assert.equal(choose('対類', 'outsider')?.deck, '国字', 'giving up is taking part');
  game.end();
  game.start();
  assert.equal(choose('諺', 'outsider'), null, 'in an earlier game, not in this one');
});

test('whoever pressed Start keeps the quiz while they write the first answer', () => {
  const { game, choose } = startWithDeck();
  game.end();
  game.start('a');
  assert.equal(choose('国字', 'outsider')?.deck, '諺');
  game.join('b', 'Ben');
  game.leave('a');
  assert.equal(choose('対類', 'outsider'), null, 'not once they are gone');

  game.start('b');
  mock.timers.tick(30_000);
  mock.timers.tick(GRACE);
  assert.equal(game.view().phase, 'reveal');
  assert.equal(choose('諺', 'outsider'), null, 'nor for a whole question without trying');
});

test('someone who has left cannot end the quiz of the others', () => {
  const { game, choose } = startWithDeck();
  game.join('b', 'Ben');
  game.giveUp('a', 1);
  game.submit('b', 1, RIGHT, []);
  game.leave('a');
  assert.equal(choose('国字', 'a')?.deck, '諺');
  assert.equal(game.view().phase, 'reveal');
});

test('choosing the same settings again does not end a quiz', () => {
  const { game, choose } = startWithDeck();
  assert.equal(choose('諺', 'a'), null);
  assert.equal(game.view().phase, 'question');
});

test('picks one way to ask at random, and shows its choices', (t) => {
  const half = (before: string, answer: string, choices: string) =>
    ({ before, reading: '◯◯', after: '', choices, answers: [answer], meaning: '' });
  const yoji = new Game({
    ...QUIET,
    decks: ask([half('一', '前', 'まえ'), half('二', '後', 'あと')]),
  });
  yoji.join('a', 'Aki');
  let roll = 0;
  t.mock.method(Math, 'random', () => roll);
  yoji.start();
  assert.deepEqual(yoji.view().prompt, { before: '一', reading: '◯◯', after: '', choices: 'まえ', deck: undefined });
  yoji.end();
  roll = 0.99;
  yoji.start();
  assert.deepEqual(yoji.view().prompt, { before: '二', reading: '◯◯', after: '', choices: 'あと', deck: undefined });
});

test('ends when nobody is trying', () => {
  game.start();
  for (let i = 0; i < IDLE_LIMIT; i++) {
    assert.equal(game.view().phase, 'question');
    mock.timers.tick(40_000);
    mock.timers.tick(REVEAL);
  }
  assert.equal(game.view().phase, 'over');
});

test('does not wait for someone who left, and keeps their score', () => {
  game.start();
  game.submit('b', 1, RIGHT, []);
  game.leave('a');
  assert.equal(game.view().phase, 'reveal');
  game.leave('b');
  game.join('b', 'Ben');
  assert.equal(score('b'), 1);
  mock.timers.tick(EMPTY_LIMIT);
  assert.equal(emptied, 0, 'someone came back');
});

test('closes after everyone has gone', () => {
  game.start();
  game.submit('a', 1, RIGHT, []);
  game.giveUp('b', 1);
  game.leave('a');
  game.leave('b');
  mock.timers.tick(EMPTY_LIMIT);
  assert.equal(emptied, 1);
  assert.equal(summaries.length, 1);
});

test('counts the open question when a quiz is ended early, if anyone tried it', () => {
  game.start();
  game.end();
  assert.equal(summaries.length, 0, 'nothing to report');
  game.start();
  assert.equal(game.submit('a', 1, RIGHT, []), null, 'an answer to the first quiz');
  game.submit('a', 2, RIGHT, []);
  game.end();
  assert.deepEqual(summaries[0]!.standings.map((s) => [s.id, s.score]), [['a', 1], ['b', 0]]);
  assert.deepEqual(summaries[0]!.questions.map((q) => q.solvedBy), [['a']]);
});

test('keeps the final scores of someone who leaves, until the next game', () => {
  game.start();
  for (const number of [1, 2]) {
    game.submit('b', number, RIGHT, []);
    game.giveUp('a', number);
    mock.timers.tick(REVEAL);
  }
  assert.equal(summaries[0]!.questions.length, 2, 'the last question is listed once');
  game.leave('b');
  assert.equal(score('b'), 2);
  game.start();
  assert.deepEqual(game.view().players.map((player) => player.id), ['a']);
});

test('gives a refused player the point once somebody else agrees', () => {
  game.start();
  refuseAki(1);
  assert.equal(player('a').appealing, false);
  game.appeal('a', 1);
  assert.equal(player('a').appealing, true);
  assert.equal(score('a'), 0);
  game.agree('b', 1, 'a');
  assert.equal(player('a').status, 'correct');
  assert.equal(player('a').appealing, false);
  assert.equal(score('a'), 1);
  game.agree('b', 1, 'a');
  assert.equal(score('a'), 1, 'one point only');
  assert.equal(game.view().phase, 'reveal');
  game.end();
  assert.deepEqual(summaries[0]!.questions.map((q) => q.solvedBy), [['a']]);
});

test('gives a refused player the point at once if nobody else is there', () => {
  game.start();
  refuseAki(1);
  game.leave('b');
  game.appeal('a', 1);
  assert.equal(player('a').status, 'correct');
  assert.equal(player('a').appealing, false);
  assert.equal(score('a'), 1);
});

test('hands over the last answer that was granted, just as it came', () => {
  game.start();
  game.submit('a', 1, [[[0, 0, 0, 1]], [[0, 0, 0, 1]]], []);
  refuseAki(1);
  assert.notDeepEqual(game.writing![0]!.boxes, REFUSED, 'others get less detail');
  game.appeal('a', 1);
  assert.deepEqual(outcomes(), [['a', 1, 'gave up', 2, 0, 0], ['b', 1, 'gave up', 0, 0, 0]]);
  game.agree('b', 1, 'a');
  const [{ boxes } = {}] = answered;
  assert.deepEqual(boxes, REFUSED);
  assert.deepEqual(outcomes(), [['a', 1, 'appealed', 2, 0, 0]]);
});

test('keeps writing to itself that was granted after a hint', () => {
  game.start();
  game.hint('a', 1);
  refuseAki(1);
  game.appeal('a', 1);
  game.agree('b', 1, 'a');
  assert.equal(score('a'), 1);
  const granted = answered.at(-1)!;
  assert.deepEqual([granted.player, granted.outcome, granted.hints, granted.boxes], ['a', 'appealed', 1, undefined]);
});

test('reports how everyone who plays did on a question', () => {
  game.join('c', 'Chi');
  game.join('d', 'Dai');
  game.start('d');
  mock.timers.tick(2000);
  game.submit('a', 1, RIGHT, []);
  game.submit('b', 1, WRONG, []);
  game.hint('c', 1);
  mock.timers.tick(3000);
  game.submit('b', 1, WRONG, []);
  game.submit('b', 1, RIGHT, []);
  mock.timers.tick(AFTER_FIRST);
  // A hint that was not enough is a try. Dai only watches.
  assert.equal(answered[0]!.players, 3);
  assert.deepEqual(outcomes(), [
    ['a', 1, 'right', 1, 0, 2],
    ['b', 1, 'retried', 3, 0, 5],
    ['c', 1, 'wrong', 0, 1, 2],
  ]);

  mock.timers.tick(REVEAL);
  game.submit('a', 2, WRONG, []);
  game.leave('a');
  game.leave('c');
  game.giveUp('b', 2);
  game.giveUp('d', 2);
  assert.deepEqual(
    answered.map(({ quiz, kind, deck, question, players }) => [quiz === answered[0]!.quiz, kind, deck, question.answers[0], players]),
    Array(3).fill([true, 'quiz', '諺', '匕首', 4]),
  );
  // Someone who left may have tried it before.
  assert.deepEqual(outcomes(), [['a', 2, 'wrong', 1, 0, 0], ['b', 2, 'gave up', 0, 0, 0], ['d', 2, 'gave up', 0, 0, 0]]);
});

test('reports nobody who only watches', () => {
  game.start('a');
  mock.timers.tick(40_000);
  assert.deepEqual(outcomes(), [], 'not even whoever pressed Start');
  mock.timers.tick(REVEAL);
  game.submit('b', 2, RIGHT, []);
  game.giveUp('a', 2);
  outcomes();
  game.join('c', 'Chi');
  mock.timers.tick(REVEAL);
  game.giveUp('a', 3);
  mock.timers.tick(40_000);
  assert.deepEqual(outcomes(), [['a', 3, 'gave up', 0, 0, 0], ['b', 3, 'blank', 0, 0, null]]);
});

test('reports nobody who was still writing when the quiz was ended', () => {
  game.start('a');
  game.submit('a', 1, WRONG, []);
  game.submit('b', 1, RIGHT, []);
  game.end();
  assert.deepEqual(outcomes(), [['b', 1, 'right', 1, 0, 0]]);
  game.start('a');
  game.submit('a', 2, WRONG, []);
  game.end();
  assert.deepEqual(outcomes(), []);
  assert.equal(summaries.length, 2);
});

test('tells quizzes apart, and rounds of misses from others', () => {
  game.start('a');
  game.giveUp('a', 1);
  game.giveUp('b', 1);
  game.end();
  game.startMisses('a');
  game.giveUp('a', 2);
  game.giveUp('b', 2);
  game.end();
  assert.deepEqual(answered.map(({ kind }) => kind), ['quiz', 'quiz', 'again', 'again']);
  assert.equal(new Set(answered.map(({ quiz }) => quiz)).size, 2);
});

test('only lets a player ask while the answer to that question is shown', () => {
  game.start();
  game.submit('a', 1, REFUSED, []);
  game.appeal('a', 1);
  assert.equal(player('a').appealing, false, 'too early');
  refuseAki(1);
  mock.timers.tick(REVEAL);
  refuseAki(2);
  game.appeal('a', 1);
  assert.equal(player('a').appealing, false, 'an old question');
  game.appeal('a', 2);
  assert.equal(player('a').appealing, true);
});

test('only lets a player ask who is there and was refused', () => {
  game.start();
  game.submit('a', 1, [...RIGHT_LINE, ...RIGHT_LINE], []);
  game.giveUp('b', 1);
  game.appeal('a', 1);
  assert.equal(player('a').appealing, false, 'has the point already');
  game.appeal('b', 1);
  assert.equal(player('b').appealing, false, 'wrote nothing');
  game.appeal('nobody', 1);
  mock.timers.tick(REVEAL);
  refuseAki(2);
  game.leave('a');
  game.appeal('a', 2);
  assert.equal(player('a').appealing, false, 'left');
});

test('only lets a player ask whose last answer has as many boxes as an answer has kanji', () => {
  const lengths = new Game({
    ...QUIET,
    decks: ask({ before: '', reading: 'ふんどし', after: '', answers: ['褌', '犢鼻褌'], meaning: '' }),
    settings: () => ({ ...settings, points: 5 }),
  });
  lengths.join('a', 'Aki');
  lengths.start();
  let number = 0;
  for (const [first, last, status] of [[3, 1, 'correct'], [1, 3, 'correct'], [1, 2, 'gave up'], [3, 4, 'gave up']] as const) {
    number++;
    for (const count of [first, last]) lengths.submit('a', number, Array(count).fill([[0, 0, 1, 1]]), []);
    lengths.giveUp('a', number);
    lengths.appeal('a', number);
    assert.equal(lengths.view().players[0]!.status, status, `${last} boxes`);
    lengths.ready('a', number);
  }
});

test('only counts the agreement of somebody else who is there', () => {
  game.join('c', 'Chika');
  game.start();
  refuseAki(1);
  game.giveUp('c', 1);
  game.agree('b', 1, 'a');
  assert.equal(score('a'), 0, 'nobody asked');
  mock.timers.tick(REVEAL);
  refuseAki(2);
  game.giveUp('c', 2);
  game.appeal('a', 2);
  game.leave('c');
  game.agree('a', 2, 'a');
  game.agree('c', 2, 'a');
  game.agree('nobody', 2, 'a');
  game.agree('b', 2, 'nobody');
  game.agree('b', 1, 'a');
  assert.equal(score('a'), 0);
  assert.equal(player('a').appealing, true);
  game.agree('b', 2, 'a');
  assert.equal(score('a'), 1);
});

test('does not move on while a request is open', () => {
  game.start();
  refuseAki(1);
  game.appeal('a', 1);
  game.ready('a', 1);
  game.ready('b', 1);
  assert.equal(game.view().phase, 'reveal');
  game.agree('b', 1, 'a');
  assert.equal(game.view().number, 2, 'everyone was ready');
  assert.equal(score('a'), 1);
});

test('drops a request when the time is up', () => {
  game.start();
  refuseAki(1);
  game.appeal('a', 1);
  mock.timers.tick(REVEAL);
  assert.equal(game.view().number, 2);
  assert.equal(player('a').appealing, false);
  assert.equal(player('a').appealed, false);
  game.agree('b', 1, 'a');
  game.agree('b', 2, 'a');
  assert.equal(score('a'), 0);
  refuseAki(2);
  game.appeal('a', 2);
  assert.equal(player('a').appealing, true, 'one request for each question');
  assert.equal(player('a').appealed, true);
  game.end();
  assert.equal(player('a').appealing, false);
  game.leave('b');
  assert.equal(score('a'), 0, 'the scores are final');
});

test('grants an open request when everyone else leaves', () => {
  game.join('c', 'Chika');
  game.start();
  refuseAki(1);
  game.giveUp('c', 1);
  game.appeal('a', 1);
  game.ready('a', 1);
  game.leave('b');
  assert.equal(score('a'), 0, 'Chika can still agree');
  game.leave('c');
  assert.equal(score('a'), 1);
  assert.equal(game.view().number, 2, 'everyone left was ready');
});

test('drops the request of someone who leaves, for good', () => {
  game.start();
  refuseAki(1);
  game.appeal('a', 1);
  game.leave('a');
  assert.equal(player('a').appealing, false);
  game.join('a', 'Aki');
  assert.equal(player('a').appealed, true, 'so that the page can tell');
  game.agree('b', 1, 'a');
  game.appeal('a', 1);
  assert.equal(player('a').appealing, false, 'one request for each question');
  assert.equal(score('a'), 0);
});

test('does not wait for the request of someone who leaves', () => {
  game.start();
  refuseAki(1);
  game.appeal('a', 1);
  game.ready('b', 1);
  game.leave('a');
  assert.equal(game.view().number, 2);
  assert.equal(score('a'), 0);
});

test('can be won with a granted point', () => {
  game.start();
  for (const number of [1, 2]) {
    refuseAki(number);
    game.appeal('a', number);
    game.agree('b', number, 'a');
    assert.equal(game.view().phase, 'reveal');
    mock.timers.tick(REVEAL);
  }
  assert.equal(game.view().phase, 'over');
  assert.deepEqual(summaries[0]!.standings.map((s) => [s.id, s.score]), [['a', 2], ['b', 0]]);
  assert.deepEqual(summaries[0]!.questions.map((q) => q.solvedBy), [['a'], ['a']]);
});

/** A question whose kanji are digits, each with as many strokes as it says. */
function startDigits(grade: GameOptions['grade'] = () => ({ answer: null, readAs: '' })): Game {
  const digits = new Game({
    ...QUIET,
    decks: ask({ before: '', reading: '', after: '', answers: ['123457', '9'], meaning: '' }),
    grade,
    strokes: (digit) => Array.from({ length: Number(digit) }, (_, i) => [i, i, i, i]),
  });
  digits.join('a', 'Aki');
  digits.join('b', 'Ben');
  digits.start();
  return digits;
}

test('shows a third of each kanji, then two thirds, but all only of a single stroke', () => {
  const digits = startDigits();
  for (const expected of [[1, 1, 1, 2, 2, 3], [1, 1, 2, 3, 4, 5]]) {
    const { number, boxes } = digits.hint('a', 1)!;
    assert.equal(number, 1);
    assert.deepEqual(boxes.map((strokes) => strokes.length), expected);
    assert.deepEqual(boxes[5], Array.from({ length: expected[5]! }, (_, i) => [i, i, i, i]), 'the first strokes');
  }
});

test('tells the grader which strokes a player could have copied from a hint', () => {
  const told: FlatStroke[][][] = [];
  const digits = startDigits((_boxes, _readings, _question, shown) => {
    told.push(shown);
    return { answer: null, readAs: '' };
  });
  const { boxes } = digits.hint('a', 1)!;
  const write = (...counts: number[]) => counts.map((count) => Array(count).fill([0, 0, 1, 1]) as FlatStroke[]);
  digits.submit('a', 1, write(1, 1, 1, 2, 2, 3), []);
  digits.submit('a', 1, write(1, 2, 3, 3, 5, 6), []);
  digits.submit('a', 1, write(1), []);
  digits.submit('b', 1, write(1, 1, 1, 2, 2, 3), []);
  assert.deepEqual(told, [
    [[], ...boxes.slice(1)],
    // With every stroke of a kanji it is no copy.
    [[], [], [], boxes[3], [], boxes[5]],
    [[], ...boxes.slice(1)],
    [],
  ]);
});

test('gives each player two hints for each question', () => {
  game.start();
  assert.equal(game.hintOf('a'), null);
  assert.ok(game.hint('a', 1));
  assert.ok(game.hint('a', 1));
  assert.equal(game.hint('a', 1), null);
  assert.equal(player('a').hints, 2);
  assert.equal(player('b').hints, 0);
  assert.equal(game.hintOf('b'), null);
  assert.equal(game.view().answer, null);
  game.leave('a');
  game.join('a', 'Aki');
  assert.equal(game.hintOf('a')!.boxes.length, 2, 'still there for someone who comes back');
  refuseAki(1);
  mock.timers.tick(REVEAL);
  assert.equal(player('a').hints, 0);
  assert.equal(game.hintOf('a'), null);
  assert.equal(game.hint('a', 1), null, 'an old question');
  assert.ok(game.hint('a', 2));
});

test('only gives hints to a player who is still writing', () => {
  assert.equal(game.hint('a', 0), null, 'no question yet');
  game.start();
  assert.equal(game.hint('nobody', 1), null);
  game.hint('a', 1);
  game.submit('a', 1, RIGHT, []);
  assert.equal(game.hint('a', 1), null, 'has the point');
  assert.equal(game.hintOf('a'), null);
  assert.equal(player('a').hints, 1);
  game.join('c', 'Chika');
  game.giveUp('b', 1);
  assert.equal(game.hint('b', 1), null, 'gave up');
  mock.timers.tick(AFTER_FIRST);
  assert.equal(game.view().phase, 'reveal');
  assert.equal(game.hint('c', 1), null, 'too late');
  assert.equal(player('c').hints, 0);
  assert.equal(score('a'), 1, 'a hint costs nothing');
});

test('counts a hint as trying the question', () => {
  game.start();
  for (let number = 1; number <= IDLE_LIMIT; number++) {
    game.hint('a', number);
    mock.timers.tick(40_000);
    mock.timers.tick(REVEAL);
  }
  assert.equal(game.view().phase, 'question');
});

test('reports who had a hint, also when the point is granted later', () => {
  game.start();
  game.hint('a', 1);
  refuseAki(1);
  game.appeal('a', 1);
  game.agree('b', 1, 'a');
  assert.equal(player('a').hints, 1, 'for the page to show');
  mock.timers.tick(REVEAL);
  game.hint('b', 2);
  game.submit('a', 2, RIGHT, []);
  game.end();
  const questions = summaries[0]!.questions.map(({ solvedBy, hinted }) => ({ solvedBy, hinted }));
  assert.deepEqual(questions, [{ solvedBy: ['a'], hinted: ['a'] }, { solvedBy: ['a'], hinted: ['b'] }]);
});

/** A deck whose questions all have different answers. */
const deckOf = (name: string, answers: string) => ({
  name,
  questions: [...answers].map((answer) => ({ before: name, reading: 'よみ', after: '', answers: [answer], meaning: `${answer}の意味` })),
});

/** A quiz with these decks as a mix, where writing [[[1, …]]] is right. */
function startMix(decks: ReturnType<typeof deckOf>[], points = 3) {
  let chosen: Settings = { deck: 'ミックス', points, seconds: 30 };
  const mix = new Game({
    ...QUIET,
    decks: () => decks,
    settings: () => chosen,
    grade: (boxes, _, { answers }) => ({ answer: boxes[0]![0]![0] === 1 ? answers[0]! : null, readAs: '二' }),
    strokes: () => [[0, 0, 1, 1]],
    onTimeUp: (number) => mix.finish(number),
    onOver: (summary) => summaries.push(summary),
  });
  mix.join('a', 'Aki');
  mix.start();
  /** Have Aki answer the open question, and go on. */
  const play = (isRight: boolean) => {
    const { number } = mix.view();
    mix.submit('a', number, isRight ? RIGHT_LINE : [[[0, 0, 1, 1]]], []);
    mix.giveUp('a', number);
    mix.ready('a', number);
  };
  const choose = (settings: Settings) => (chosen = settings);
  return { mix, play, choose };
}

test('asks from each deck of a mix equally often, and says which it is', () => {
  const { mix, play } = startMix([deckOf('大', '一二三四五六七八九'), deckOf('小', '百千')], 12);
  const asked: string[] = [];
  while (mix.view().phase !== 'over') {
    const { prompt } = mix.view();
    assert.equal(prompt!.deck, prompt!.before);
    asked.push(prompt!.before);
    play(true);
  }
  assert.equal(asked.length, 12);
  for (let i = 0; i < 12; i += 2) assert.deepEqual([asked[i], asked[i + 1]].sort(), ['大', '小']);
  // The small deck starts over once all of it was asked, but no sooner.
  const small = mix.review!.filter(({ prompt }) => prompt.deck === '小').map(({ answers }) => answers[0]);
  for (let i = 0; i < 6; i += 2) assert.deepEqual([small[i], small[i + 1]].sort(), ['千', '百']);
});

test('goes on through a deck where the last quiz with it stopped', () => {
  const { mix, play } = startMix([deckOf('ミックス', '一二三四')], 2);
  assert.equal(mix.view().prompt!.deck, undefined, 'not a mix');
  const asked = new Set<string>();
  for (let quiz = 0; quiz < 2; quiz++) {
    play(true);
    play(true);
    for (const { answers } of mix.review!) asked.add(answers[0]!);
    mix.start();
  }
  assert.equal(asked.size, 4);
});

test('shows every question again once the quiz is over, with who solved it and what they wrote', () => {
  game.start();
  assert.equal(game.review, null);
  game.hint('b', 1);
  game.submit('a', 1, RIGHT_LINE, []);
  game.submit('b', 1, REFUSED, []);
  game.giveUp('b', 1);
  assert.equal(game.review, null);
  assert.equal(game.drawings(1), null);
  mock.timers.tick(REVEAL);
  game.join('c', 'Chika');
  game.submit('a', 2, RIGHT_LINE, []);
  game.leave('b');
  game.end();
  const prompt = { before: '', reading: 'アイクチ', after: 'に鍔', choices: undefined, deck: undefined };
  const word = { prompt, answers: ['匕首', '合口'], meaning: '意味' };
  assert.deepEqual(game.review, [
    { number: 1, ...word, players: ['a', 'b'], solvedBy: ['a'], hinted: ['b'] },
    { number: 2, ...word, players: ['a', 'c'], solvedBy: ['a'], hinted: [] },
  ]);
  const missed = (id: string) => missedBy(id, game.review!).map(({ number }) => number);
  assert.deepEqual([missed('a'), missed('b')], [[], [1]]);
  assert.deepEqual(missed('c'), [2], 'not the one before they came');
  const { models, writing } = game.drawings(1)!;
  assert.deepEqual(models.map(({ kanji }) => kanji), ['匕', '首']);
  assert.deepEqual(writing, [
    { id: 'a', boxes: RIGHT_LINE, readAs: '匕育' },
    { id: 'b', boxes: [[[0, 0, 1, 1]], [[0, 1, 1, 0]]], readAs: '匕育' },
  ]);
  assert.equal(game.drawings(3), null);
  game.start();
  assert.equal(game.review, null);
});

test('counts a question as missed after a hint or giving up, even if you were away when it ended', () => {
  for (const attempt of ['hint', 'giveUp'] as const) {
    game.join('a', 'Aki');
    game.join('b', 'Ben');
    game.join('c', 'Chika');
    game.start();
    game[attempt]('a', game.number);
    game.leave('a');
    game.leave('c');
    game.submit('b', game.number, RIGHT_LINE, []);
    game.join('a', 'Aki');
    game.end();
    assert.deepEqual(game.review!.map(({ players }) => players), [['a', 'b']], attempt);
    assert.equal(missedBy('a', game.review!).length, 1, attempt);
  }
});

test('asks the misses of the last quiz again, each once, however many points that gives', () => {
  const { mix, play, choose } = startMix([deckOf('大', '一二三四五六七八九'), deckOf('小', '百千')], 2);
  mix.startMisses('a');
  assert.equal(mix.view().number, 1, 'not in the middle of a quiz');
  for (const isRight of [false, true, false, false, false, true]) play(isRight);
  const missed = missedBy('a', mix.review!).map(({ answers }) => answers[0]);
  assert.equal(missed.length, 4);
  mix.join('b', 'Ben');
  mix.startMisses('b');
  assert.equal(mix.view().phase, 'over', 'Ben has missed nothing');
  // Another deck for later doesn't change which questions these are.
  choose({ deck: '国字', points: 1, seconds: 60 });
  mix.leave('b');
  mix.startMisses('a');
  const { settings, prompt, next, remaining } = mix.view();
  assert.deepEqual(settings, { deck: 'ミックス', points: 1, seconds: 60, misses: 4 });
  assert.equal(prompt!.deck, prompt!.before);
  assert.equal(next!.deck, '国字');
  assert.equal(remaining, 60_000);
  for (let place = 1; place <= 4; place++) {
    assert.deepEqual([mix.view().phase, mix.view().place], ['question', place]);
    play(place !== 2);
  }
  assert.equal(mix.view().phase, 'over');
  assert.deepEqual(mix.review!.map(({ answers }) => answers[0]).sort(), missed.sort());
  assert.deepEqual(summaries.at(-1)!.standings, [{ id: 'a', name: 'Aki', score: 3 }]);
  mix.startMisses('a');
  assert.equal(mix.view().settings.misses, 1, 'and the misses of those');
  play(true);
  mix.startMisses('a');
  assert.equal(mix.view().phase, 'over');
  mix.start();
  assert.deepEqual(mix.view().settings, { deck: '国字', points: 1, seconds: 60 });
});

test('a round of misses also ends when nobody is trying', () => {
  const { mix, play } = startMix([deckOf('大', '一二三四五六七八九')], 1);
  for (const isRight of [false, false, false, false, false, true]) play(isRight);
  mix.join('b', 'Ben');
  mix.startMisses('a');
  for (let i = 0; i < IDLE_LIMIT; i++) {
    assert.equal(mix.view().phase, 'question');
    mock.timers.tick(30_000);
    mock.timers.tick(REVEAL);
  }
  assert.equal(mix.view().phase, 'over');
});
