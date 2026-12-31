import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { startQuiz } from './quiz.ts';

const deck = [{ before: '高い', reading: 'やま', after: 'に登る', answers: ['山'], meaning: 'まわりより高い所' }];
/** The server ignores a second answer that comes sooner than this. */
const BETWEEN_ANSWERS = 600;
/** The page ignores keys for this long after a question ends. */
const BEFORE_NEXT = 1100;
const BUTTON = '#writing figure > button:visible';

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

  await ben.see(BUTTON, '合ってるはず');
  await aki.see('#main', 'Next');
  assert.equal(await aki.quiz.locator(BUTTON).count(), 0, 'nothing to ask or agree to');
  await ben.click(BUTTON);
  await ben.see('#writing span', 'Waiting for someone to agree…');
  assert.equal(await ben.quiz.locator(BUTTON).count(), 0);

  await aki.see(BUTTON, '認める');
  await sleep(BEFORE_NEXT);
  await aki.quiz.locator(BUTTON).focus();
  await aki.page.keyboard.press('Enter');
  await aki.see('#main', '1/2');
  await aki.see(BUTTON, '認める');
  await aki.click(BUTTON);
  for (const player of [aki, ben]) {
    await player.see('#writing .correct figcaption', 'Ben');
    await player.see('#players', /Ben\s*correct\s*1/);
    assert.equal(await player.quiz.locator(BUTTON).count(), 0);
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
  assert.equal(await aki.quiz.locator(BUTTON).count(), 0, 'too many boxes');

  await aki.click('#main');
  await aki.see('#main', 'Submit');
  await sleep(BETWEEN_ANSWERS);
  await aki.write('川');
  await aki.click('#main');
  await aki.see('#result', 'Not quite');
  await aki.click('#give-up');
  await sleep(BEFORE_NEXT);
  await aki.quiz.locator(BUTTON).focus();
  await aki.page.keyboard.press('Space');
  await aki.see('#main', 'Submit');
  assert.match(await aki.text('#players'), /0$/, 'Space only presses Next');

  await aki.write('川');
  await aki.click('#main');
  await aki.see('#result', 'Not quite');
  await aki.click('#give-up');
  await aki.click(BUTTON);
  await aki.see('#result.correct', 'Correct!');
  await aki.see('#writing .correct figcaption', 'Aki');
  await aki.see('#players', /correct\s*1/);
  assert.deepEqual(problems, []);
});

test('others can act while a player presses a button', async (t) => {
  const { open, problems } = await startQuiz(t, { deck });
  const aki = await open('Aki', { width: 1000, height: 600 });
  await aki.see('#players', 'Aki');
  const ben = await open('Ben');
  await aki.see('#players', 'Ben');
  const chika = await open('Chika');
  await aki.see('#players', 'Chika');
  await aki.click('#main');
  await aki.see('#main', 'Submit');
  await aki.write('山');
  await aki.click('#main');
  for (const player of [ben, chika]) {
    await player.see('#main', 'Submit');
    await player.write('川');
    await player.click('#main');
    await player.see('#result', 'Not quite');
    await player.click('#give-up');
  }
  await aki.see('#main', 'Next');
  assert.equal(await aki.quiz.locator(BUTTON).count(), 0, 'has the point already');

  await ben.quiz.locator(BUTTON).hover();
  await ben.page.mouse.down();
  await chika.click('#main');
  await ben.see('#main', '1/3');
  await ben.page.mouse.up();
  await ben.see('#writing span', 'Waiting for someone to agree…');

  // The cards may be out of view, but the scores and Next are not.
  await aki.see('#players', /Ben\s*asks for the point\s*0/);
  await ben.click('#main');
  await ben.see('#main:disabled', 'Next');
  await aki.click('#main');
  await aki.see('#main:disabled', '2/3');

  await chika.click('figure:has-text("Chika") button:visible');
  await aki.see('#players', /Chika\s*asks for the point\s*0/);
  await aki.quiz.locator('figure:has-text("Ben") button:visible').hover();
  await aki.page.mouse.down();
  await ben.click('figure:has-text("Chika") button:visible');
  await aki.see('#players', /Chika\s*correct\s*1/);
  assert.deepEqual(await aki.quiz.locator('#writing figcaption').allTextContents(), ['Answer', 'Aki', 'Ben', 'Chika']);
  await aki.page.mouse.up();
  // Everyone was ready, so the point brings the next question.
  await aki.see('#main', 'Submit');
  await aki.see('#players', /Ben\s*writing\s*1/);
  assert.deepEqual(problems, []);
});

test('a player who opens the quiz again cannot ask twice', async (t) => {
  const { open, problems } = await startQuiz(t, { deck, discord: true });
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
  await ben.click(BUTTON);
  await aki.see(BUTTON, '認める');
  await ben.page.reload();
  await ben.see('#writing figcaption', 'Ben');
  assert.equal(await ben.quiz.locator(BUTTON).count(), 0);
  assert.deepEqual(problems, []);
});
