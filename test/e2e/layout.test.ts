import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startQuiz } from './quiz.ts';

const choices = '１ いっせん　２ せっか　３ らいめい　４ ふうりん　５ かざん\nヒント：とてもすばやいこと';
const meaning = '電光石火（でんこうせっか）\n' + 'いなずまの光や、石を打ったときに出る火。とてもすばやいことのたとえ。'.repeat(8);
const deck = [{ before: '電光', reading: '◯◯', after: '', choices, answers: ['石火'], meaning }];

// A mix also shows the name of the deck.
for (const name of ['試し', '四字 mix']) test(`keeps the buttons and the scores in view in ${name}`, async (t) => {
  const { open, problems } = await startQuiz(t, { deck });
  const player = await open('Aki');
  await player.see('#main', 'Start');
  assert.ok(await player.quiz.locator('#choices').isHidden());
  await player.quiz.locator('#settings select >> nth=0').selectOption(name);
  await player.click('#main');
  await player.see('#choices', 'ヒント');
  assert.equal(await player.quiz.locator('#source').isVisible(), name !== '試し');

  const { page } = player;
  const inView = (selector: string) =>
    page.locator(selector).evaluate((element) => element.getBoundingClientRect().bottom <= innerHeight);
  const scrollsSideways = () => page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  for (const [width, height] of [[1540, 690], [1000, 600]] as const) {
    await page.setViewportSize({ width, height });
    for (const button of ['#main', '#give-up']) assert.ok(await inView(button), `${button} at ${width}x${height}`);
    assert.ok(!(await scrollsSideways()), `${width}x${height}`);
  }
  // Phones, less what Discord shows above and below the quiz.
  for (const [width, height] of [[390, 700], [360, 560], [844, 340], [740, 300], [667, 320], [568, 320]] as const) {
    await page.setViewportSize({ width, height });
    await page.waitForTimeout(100);
    for (const selector of ['#main', '#give-up', '#result']) assert.ok(await inView(selector), `${selector} at ${width}x${height}`);
    assert.ok(!(await scrollsSideways()), `${width}x${height}`);
    const { width: box } = await player.box(0);
    assert.ok(box > 170, `box of ${box} at ${width}x${height}`);
    const edges = await page.evaluate(() =>
      ['#source', '#prompt', '#choices', '#boxes']
        .map((selector) => document.querySelector(selector)!.getBoundingClientRect())
        .flatMap(({ top, bottom, height }) => (height ? [top, bottom] : [])),
    );
    assert.deepEqual(edges, edges.toSorted((a, b) => a - b), `nothing overlaps at ${width}x${height}`);
  }

  await page.setViewportSize({ width: 1540, height: 690 });
  await player.write('一二');
  await player.click('#main');
  await player.see('#result', 'Not quite');
  await player.click('#give-up');
  await player.see('#meaning', 'すばやい');
  for (const selector of ['#players', '#main', '#writing figure > button']) assert.ok(await inView(selector), selector);
  assert.deepEqual(problems, []);
});

test('makes the boxes smaller for a long sentence', async (t) => {
  const long = { before: 'とても長い文なので、'.repeat(12), reading: 'やま', after: 'に登る', answers: ['山'], meaning: '' };
  const { open } = await startQuiz(t, { deck: [long] });
  const player = await open('Aki');
  await player.click('#main');
  await player.see('#main', 'Submit');
  for (const [width, height] of [[1540, 690], [1000, 600], [390, 750]] as const) {
    await player.page.setViewportSize({ width, height });
    await player.page.waitForFunction(() => document.querySelector('#main')!.getBoundingClientRect().bottom <= innerHeight, null, {
      timeout: 2000,
    });
  }
});

test('keeps the row above the drawings on one line, however long the name', async (t) => {
  const { open } = await startQuiz(t, { deck });
  const aki = await open('Aki');
  await aki.see('#players', 'Aki');
  const player = await open('Alexander the Great of Macedon');
  await aki.see('#players', 'Alexander');
  await aki.click('#main');
  await player.see('#main', 'Submit');
  await player.write('一二');
  await player.click('#main');
  await player.see('#result', 'Not quite');
  await player.click('#give-up');
  await aki.click('#give-up');
  await player.click('#writing figure > button:visible');
  const note = player.quiz.locator('#writing span');
  await note.waitFor();
  for (const [width, height] of [[1540, 690], [390, 800]] as const) {
    await player.page.setViewportSize({ width, height });
    const { bottom, drawings } = await note.evaluate((element) => ({
      bottom: element.getBoundingClientRect().bottom,
      drawings: element.parentElement!.querySelector('div')!.getBoundingClientRect().top,
    }));
    assert.ok(bottom <= drawings, `${width}x${height}`);
    assert.ok(await player.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${width}x${height}`);
  }
});

test('a tap just after the time runs out does not skip the answer', async (t) => {
  const { open } = await startQuiz(t, { deck, points: 9 });
  const aki = await open('Aki', { width: 844, height: 340 });
  await aki.see('#players', 'Aki');
  await aki.click('#main');
  await aki.see('#main', 'Submit');
  await aki.write('石火');
  const { x, y } = (await aki.quiz.locator('#main').boundingBox())!;
  await aki.page.mouse.click(x + 50, y + 20);
  await aki.see('#main', 'Next');
  await aki.page.mouse.click(x + 50, y + 20);
  await aki.see('#main:enabled', 'Next');
  assert.ok(await aki.quiz.locator('#answer').isVisible());
  await aki.click('#main');
  await aki.see('#main', 'Submit');
});
