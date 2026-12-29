import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startQuiz } from './quiz.ts';

const choices = '１ いっせん　２ せっか　３ らいめい　４ ふうりん　５ かざん\nヒント：とてもすばやいこと';
const meaning = '電光石火（でんこうせっか）\n' + 'いなずまの光や、石を打ったときに出る火。とてもすばやいことのたとえ。'.repeat(8);
const deck = [{ before: '電光', reading: '◯◯', after: '', choices, answers: ['石火'], meaning }];

test('keeps the buttons and the scores in view', async (t) => {
  const { open, problems } = await startQuiz(t, { deck });
  const player = await open('Aki');
  await player.see('#main', 'Start');
  assert.ok(await player.quiz.locator('#choices').isHidden());
  await player.click('#main');
  await player.see('#choices', 'ヒント');

  const { page } = player;
  const inView = (selector: string) =>
    page.locator(selector).evaluate((element) => element.getBoundingClientRect().bottom <= innerHeight);
  const scrollsSideways = () => page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
  for (const [width, height] of [[1540, 690], [1000, 600]] as const) {
    await page.setViewportSize({ width, height });
    assert.ok(await inView('#main'), `Submit at ${width}x${height}`);
    assert.ok(!(await scrollsSideways()), `${width}x${height}`);
  }
  for (const [width, height] of [[390, 800], [360, 640]] as const) {
    await page.setViewportSize({ width, height });
    assert.ok(!(await scrollsSideways()), `${width}x${height}`);
  }

  await page.setViewportSize({ width: 1540, height: 690 });
  await player.write('一二');
  await player.click('#main');
  await player.see('#result', 'Not quite');
  await player.click('#give-up');
  await player.see('#meaning', 'すばやい');
  for (const selector of ['#players', '#main', '#writing button']) assert.ok(await inView(selector), selector);
  assert.deepEqual(problems, []);
});
