import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { startQuiz } from './quiz.ts';

const deck = [{ before: '高い', reading: 'やま', after: 'に登る', answers: ['山'], meaning: 'まわりより高い所' }];
/** The server ignores a second answer that comes sooner than this. */
const BETWEEN_ANSWERS = 600;
/** The page ignores keys for this long after a question ends. */
const BEFORE_NEXT = 1100;

test('a refused player gets the point once another player agrees', async (t) => {
  const { open, results, problems } = await startQuiz(t, { deck, points: 1 });
  const aki = await open('Aki');
  await aki.see('#players', 'Aki');
  const ben = await open('Ben');
  await aki.see('#players', 'Ben');
  await aki.click('#main');
  await ben.see('#main', 'Submit');
  await ben.write('川');
  await ben.click('#main');
  await ben.see('#result', 'Not quite');
  await ben.click('#give-up');
  await aki.click('#give-up');

  await ben.see('#writing button', '合ってるはず');
  await aki.see('#main', 'Next');
  assert.equal(await aki.quiz.locator('#writing button').count(), 0, 'nothing to ask or agree to');
  await ben.click('#writing button');
  await ben.see('#writing figure', 'Waiting for someone to agree…');
  assert.equal(await ben.quiz.locator('#writing button').count(), 0);

  await aki.see('#writing button', '認める');
  await sleep(BEFORE_NEXT);
  await aki.quiz.locator('#writing button').focus();
  await aki.page.keyboard.press('Enter');
  await aki.see('#main', '1/2');
  await aki.see('#writing button', '認める');
  await aki.click('#writing button');
  for (const player of [aki, ben]) {
    await player.see('#writing .correct figcaption', 'Ben');
    await player.see('#players', /Ben\s*correct\s*1/);
    assert.equal(await player.quiz.locator('#writing button').count(), 0);
  }
  await ben.see('#result.correct', 'Correct!');
  await ben.click('#main');
  await aki.see('#result', 'Ben won with 1.');
  assert.deepEqual(results[0]!.questions.map(({ solvedBy }) => solvedBy.length), [1]);
  assert.deepEqual(problems, []);
});

test('a refused player who is alone gets the point at once', async (t) => {
  const { open, problems } = await startQuiz(t, { deck });
  const aki = await open('Aki');
  await aki.see('#players', 'Aki');
  await aki.click('#main');
  await aki.see('#main', 'Submit');
  await aki.write('二川');
  await aki.click('#main');
  await aki.see('#result', 'Not quite');
  await aki.click('#give-up');
  await aki.see('#main', 'Next');
  assert.equal(await aki.quiz.locator('#writing button').count(), 0, 'too many boxes');

  await aki.click('#main');
  await aki.see('#main', 'Submit');
  await sleep(BETWEEN_ANSWERS);
  await aki.write('川');
  await aki.click('#main');
  await aki.see('#result', 'Not quite');
  await aki.click('#give-up');
  await sleep(BEFORE_NEXT);
  await aki.quiz.locator('#writing button').focus();
  await aki.page.keyboard.press('Space');
  await aki.see('#main', 'Submit');
  assert.match(await aki.text('#players'), /0$/, 'Space only presses Next');

  await aki.write('川');
  await aki.click('#main');
  await aki.see('#result', 'Not quite');
  await aki.click('#give-up');
  await aki.click('#writing button');
  await aki.see('#result.correct', 'Correct!');
  await aki.see('#writing .correct figcaption', 'Aki');
  await aki.see('#players', /correct\s*1/);
  assert.deepEqual(problems, []);
});
