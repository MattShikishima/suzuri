import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startQuiz } from './quiz.ts';

test('two players play a whole game', async (t) => {
  const { open, results, problems } = await startQuiz(t);
  const [aki, ben] = await Promise.all([open('Aki'), open('Ben')]);
  await aki.see('#players', /Ben/);
  await ben.see('#players', /Aki/);
  await aki.click('#main');
  await Promise.all([aki.see('#main', 'Submit'), ben.see('#main', 'Submit')]);
  assert.equal(await aki.text('#prompt'), await ben.text('#prompt'));
  const word = await aki.answer();
  assert.ok(!(await aki.page.content()).includes(word), 'the page gives the answer away');

  await ben.write('一');
  await ben.click('#main');
  await ben.see('#result', 'Not quite. I read that as 一.');
  await aki.write(word);
  await aki.click('#main');
  await aki.see('#result', `Correct! ${word}`);
  assert.ok(await aki.quiz.locator('#undo').isDisabled(), 'nothing left to write');
  await ben.see('#players', /Aki\s*correct/);
  await ben.see('#result', 'Aki has it! 15 seconds left.');
  await ben.see('.box .read', 'read as 一');
  await ben.see('#clock', /^1[0-5]$/);

  await ben.click('#give-up');
  for (const player of [aki, ben]) {
    await player.see('#main', 'Next');
    await player.see('#word', word);
    assert.deepEqual(await player.quiz.locator('#writing figcaption').allTextContents(), ['Answer', 'Aki', 'Ben']);
  }
  const late = await open('Chika');
  await late.see('#writing .correct figcaption', 'Aki');
  await late.page.close();

  await aki.click('#main');
  await ben.see('#main', '1/2');
  await ben.click('#main');
  await aki.see('#main', 'Submit');
  assert.equal(await aki.text('#result'), '');
  assert.ok(await aki.quiz.locator('#writing').isHidden());

  await ben.page.close();
  await aki.see('#players .away', 'Ben');
  await aki.write(await aki.answer());
  await aki.click('#main');
  await aki.see('#main', 'Next');
  await aki.click('#main');
  await aki.see('#result', 'Aki won with 2.');
  assert.deepEqual(results.map((summary) => summary.standings.map((s) => s.score)), [[2, 0, 0]]);
  assert.deepEqual(problems, []);
});

test('empties the boxes for a new question, even after a lost connection', async (t) => {
  const { open } = await startQuiz(t);
  const aki = await open('Aki');
  await aki.see('#players', 'Aki');
  const ben = await open('Ben');
  await aki.see('#players', 'Ben');
  await aki.click('#main');
  await ben.see('#main', 'Submit');
  await ben.write('一');
  await ben.goOffline();
  await aki.see('#players .away', 'Ben');
  await aki.click('#end');
  await aki.click('#main');
  ben.comeBack();
  await ben.see('#main:enabled', 'Submit');
  await ben.click('#main');
  await ben.see('#result', 'Write something first.');

  await ben.write('一');
  await ben.goOffline();
  await aki.click('#give-up');
  await aki.click('#main');
  await aki.see('#main', 'Submit');
  await aki.click('#give-up');
  ben.comeBack();
  await ben.see('#main', 'Next');
  await ben.see('#writing figure:last-child', 'No answer');
});

test('someone outside Discord is told where to go', async (t) => {
  const { open } = await startQuiz(t, { discord: true });
  const player = await open('Aki');
  const outside = await player.page.context().newPage();
  await outside.goto('https://123456789012345678.discordsays.com/');
  await outside.locator('#result', { hasText: 'Open this from Discord with /kakitori.' }).waitFor();
  assert.ok(await outside.locator('#main').isDisabled());
});

test('says which deck comes next, and changes to it at once for someone in the quiz', async (t) => {
  const { open, choose, results } = await startQuiz(t, { discord: true });
  const aki = await open('Aki');
  await aki.see('#players', 'Aki');
  await aki.click('#main');
  await aki.see('#main', 'Submit');
  await aki.click('#give-up');
  await aki.see('#main', 'Next');
  assert.ok(await aki.quiz.locator('#next').isHidden());
  assert.equal(choose('国字', 'Ben')?.deck, '試し');
  await aki.see('#next', 'Next quiz: 国字, first to 2');
  assert.equal(choose('対類', 'Aki'), null);
  await aki.see('#prompt', 'Quiz over');
  await aki.quiz.locator('#settings option:checked', { hasText: '対類' }).waitFor({ state: 'attached' });
  assert.ok(await aki.quiz.locator('#next').isHidden());
  assert.deepEqual(results.map(({ settings }) => settings.deck), ['試し']);
});
