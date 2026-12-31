import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startQuiz } from './quiz.ts';

test('everyone in the canvas can choose the next quiz', async (t) => {
  const { open, problems } = await startQuiz(t);
  const [aki, ben] = await Promise.all([open('Aki'), open('Ben')]);
  await aki.see('#players', /Ben/);
  const [deck, points] = [aki.quiz.locator('#settings select').nth(0), aki.quiz.locator('#settings select').nth(1)];
  assert.equal(await deck.inputValue(), '試し');
  assert.equal(await points.inputValue(), '2', 'also a number that is not on the usual list');
  await deck.selectOption('四字 mix');
  await ben.quiz.locator('#settings select >> nth=0').locator('option:checked', { hasText: '四字 mix' }).waitFor({ state: 'attached' });
  await ben.quiz.locator('#settings select').nth(1).selectOption('1');
  await aki.quiz.locator('#settings select >> nth=1').locator('option:checked', { hasText: /^1 point$/ }).waitFor({ state: 'attached' });

  // Enter chooses from an open list. With the list closed it starts the quiz, as always.
  await deck.click();
  await aki.page.waitForTimeout(200);
  await aki.page.keyboard.press('ArrowUp');
  await aki.page.keyboard.press('Enter');
  await aki.page.waitForTimeout(200);
  assert.equal(await aki.text('#main'), 'Start');
  await deck.selectOption('四字 mix');
  await aki.page.keyboard.press('Enter');
  await ben.see('#main', 'Submit');
  await ben.see('#source', /^(国字|対類)$/);
  assert.ok(await ben.quiz.locator('#settings').isHidden());
  assert.deepEqual(problems, []);
});

test('shows your misses first when the quiz is over, and asks them again', async (t) => {
  const { open, results, problems } = await startQuiz(t);
  const [aki, ben] = await Promise.all([open('Aki'), open('Ben')]);
  await aki.see('#players', /Ben/);
  await aki.click('#main');
  const words: string[] = [];
  for (const solver of [ben, aki, ben]) {
    const other = solver === aki ? ben : aki;
    await Promise.all([aki.see('#main:enabled', 'Submit'), ben.see('#main:enabled', 'Submit')]);
    const word = await aki.answer();
    words.push(word);
    await other.write('一');
    await other.click('#main');
    await other.see('#result', 'Not quite');
    await other.click('#give-up');
    await solver.write(word);
    await solver.click('#main');
    for (const player of [aki, ben]) {
      await player.see('#main:enabled', 'Next');
      await player.click('#main');
    }
  }
  await aki.see('#result', 'Ben won with 2.');
  assert.deepEqual(await aki.quiz.locator('#review h2').allTextContents(), ['Your misses (2)', 'The others (1)']);
  assert.deepEqual(await aki.quiz.locator('#review .word').allTextContents(), [words[0], words[2], words[1]]);
  assert.deepEqual(await aki.quiz.locator('#review .who').allTextContents(), ['Ben', 'Ben', 'Aki']);
  assert.deepEqual(await ben.quiz.locator('#review h2').allTextContents(), ['Your misses (1)', 'The others (2)']);

  await aki.click('#review details >> nth=0');
  await aki.see('#review .correct figcaption', 'Ben');
  assert.deepEqual(await aki.quiz.locator('#review [open] figcaption').allTextContents(), ['Answer', 'Aki', 'Ben']);
  await aki.see('#review [open] .read', 'read as 一');
  // Coming back leaves open what is open, and gets the drawings for what was opened meanwhile.
  await aki.goOffline();
  assert.ok(await aki.quiz.locator('#misses').isDisabled());
  await aki.click('#review details >> nth=1');
  aki.comeBack();
  await aki.see('#result', 'Ben won with 2.');
  await aki.quiz.locator('#review [open] figure').nth(5).waitFor();

  await aki.see('#misses', 'Play your misses again (2)');
  await aki.click('#misses');
  for (const place of [1, 2]) {
    await ben.see('#source', `${place} of 2`);
    for (const player of [aki, ben]) await player.click('#give-up');
    for (const player of [aki, ben]) {
      await player.see('#main:enabled', 'Next');
      await player.click('#main');
    }
  }
  await ben.see('#main', 'Play again');
  assert.deepEqual(results.map(({ settings }) => settings.misses), [undefined, 2]);
  assert.deepEqual(problems, []);
});

test('draws a model kanji stroke by stroke', async (t) => {
  const { open, problems } = await startQuiz(t);
  const aki = await open('Aki');
  await aki.click('#main');
  await aki.see('#main', 'Submit');
  const word = await aki.answer();
  await aki.click('#give-up');
  await aki.see('#main:enabled', 'Next');
  const models = aki.quiz.locator('#writing .model');
  assert.equal(await models.count(), word.length);
  // What is left to draw, and how many strokes a faint copy shows.
  const drawing = () =>
    models.first().evaluate((model) => {
      const running = model.querySelector('svg')!.getAnimations({ subtree: true }).filter(({ playState }) => playState === 'running');
      return [running.length, model.querySelectorAll('g polyline').length] as const;
    });
  const strokes = await models.first().locator('polyline').count();
  assert.deepEqual(await drawing(), [0, 0]);
  for (let i = 0; i < 2; i++) {
    await models.first().click();
    const [running, faint] = await drawing();
    assert.equal(faint, strokes, 'only one copy, however often it is pressed');
    assert.ok(running > strokes / 2 && running <= strokes);
  }
  await aki.page.waitForFunction(() => !document.getAnimations().length, null, { timeout: 9000 });
  assert.equal(await aki.text('#main'), 'Next');
  assert.deepEqual(problems, []);
});

test('notes a stroke that seems to be missing', async (t) => {
  const word = '学校';
  const { open, results, problems } = await startQuiz(t, {
    deck: [{ before: '', reading: 'がっこう', after: 'へ行く', answers: [word], meaning: '学ぶ所' }],
  });
  const [aki, ben] = await Promise.all([open('Aki'), open('Ben')]);
  await aki.see('#players', /Ben/);
  await aki.click('#main');
  await Promise.all([aki.see('#main', 'Submit'), ben.see('#main', 'Submit')]);
  const LEFT_OUT = 7;
  await aki.write(word, LEFT_OUT);
  await aki.click('#main');
  await ben.write(word);
  await ben.click('#main');
  /** Which strokes stand out in each kanji of the answer. */
  const missing = ({ quiz }: typeof aki, section: string) =>
    quiz.locator(`${section} .model`).evaluateAll((models) =>
      models.map((model) => [...model.querySelectorAll('svg > polyline')].flatMap((line, i) => (line.matches('.missing') ? [i] : []))),
    );
  /** What it says below the writing of both players. */
  const checkNotes = async ({ quiz }: typeof aki, section: string) => {
    const notes = (name: string) => quiz.locator(`${section} figure`, { hasText: name }).locator('.read').allTextContents();
    assert.deepEqual(await notes('Aki'), ['a stroke missing?', 'a stroke missing?']);
    assert.deepEqual(await notes('Ben'), ['', '']);
  };
  for (const player of [aki, ben]) {
    await player.see('#main:enabled', 'Next');
    await checkNotes(player, '#writing');
  }
  assert.deepEqual(await missing(aki, '#writing'), [[LEFT_OUT], [LEFT_OUT]]);
  assert.deepEqual(await missing(ben, '#writing'), [[], []], 'only for whoever left it out');

  await aki.click('#end');
  await aki.click('#review summary');
  await aki.see('#review .read', 'a stroke missing?');
  await checkNotes(aki, '#review');
  assert.deepEqual(await missing(aki, '#review'), [[LEFT_OUT], [LEFT_OUT]]);
  assert.deepEqual(results[0]!.standings.map(({ score }) => score), [1, 1], 'it costs nothing');
  assert.deepEqual(problems, []);
});
