import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { startQuiz } from './quiz.ts';

/** The server ignores a second answer that comes sooner than this. */
const BETWEEN_ANSWERS = 600;
/** The page ignores keys for this long after a question ends. */
const BEFORE_NEXT = 1100;

test('plays inside Discord with only the pen, Space and Enter', async (t) => {
  const { open, results, problems } = await startQuiz(t, { discord: true, points: 1 });
  const aki = await open('Aki');
  await aki.see('#players', 'Aki');
  const ben = await open('Ben');
  await aki.see('#players', 'Ben');
  await aki.click('#main');
  await Promise.all([aki.see('#main', 'Submit'), ben.see('#main', 'Submit')]);
  const word = await aki.answer();

  // Writing has to take the keyboard away from Discord's chat box.
  await ben.page.locator('#chat').click();
  await ben.write('一');
  await ben.page.keyboard.press('Space');
  await ben.see('#result', 'I read that as 一.');
  assert.equal(await ben.page.locator('#chat').inputValue(), '');

  await sleep(BETWEEN_ANSWERS);
  await ben.write('二');
  await ben.quiz.locator('#clear').focus();
  await ben.page.keyboard.press('Enter');
  await ben.see('#result', 'I read that as 二.');

  await aki.write(word);
  await aki.page.keyboard.press('Space');
  await aki.see('#result', `Correct! ${word}`);
  await sleep(BETWEEN_ANSWERS);
  await ben.write(word);
  await ben.page.keyboard.press('Enter');
  await ben.see('#main', 'Next');
  await ben.page.keyboard.press('Enter');
  await sleep(300);
  await ben.see('#main', '0/2');

  await sleep(BEFORE_NEXT);
  await ben.page.keyboard.press('Space');
  await aki.see('#main', '1/2');
  await aki.page.keyboard.press('Enter');
  await aki.see('#result', 'Aki and Ben won with 1.');
  assert.deepEqual(results[0]!.standings.map(({ id, score }) => [id, score]), [['Aki', 1], ['Ben', 1]]);
  assert.deepEqual(problems, []);
});

test('comes back to a fresh lobby after the server restarts', async (t) => {
  const { open, restart, results, problems } = await startQuiz(t, { discord: true });
  const aki = await open('Aki');
  await aki.see('#players', 'Aki');
  const ben = await open('Ben');
  await aki.see('#players', 'Ben');
  await aki.click('#main');
  await ben.see('#main', 'Submit');
  const word = await ben.answer();
  await ben.write(word);
  await ben.click('#main');
  await ben.see('#result', `Correct! ${word}`);

  await restart();
  assert.deepEqual(results[0]!.standings.map(({ id, score }) => [id, score]), [['Ben', 1], ['Aki', 0]]);
  for (const player of [aki, ben]) {
    await player.see('#result', 'Press Start when everyone is here.');
    await player.see('#main:enabled', 'Start');
  }
  await aki.see('#players', 'Ben');
  await ben.click('#main');
  await aki.see('#main:enabled', 'Submit');
  assert.deepEqual(problems, []);
});
