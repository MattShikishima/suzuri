import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startQuiz } from './quiz.ts';

const deck = [{ before: '高い', reading: 'やま', after: 'に登る', answers: ['山'], meaning: 'まわりより高い所' }];

test('someone who is still writing when the time runs out can go on', { timeout: 30_000 }, async (t) => {
  const { open, problems } = await startQuiz(t, { deck, seconds: 2 });
  const aki = await open('Aki');
  await aki.see('#players', 'Aki');
  await aki.click('#main');
  await aki.see('#main', 'Submit');
  const box = await aki.box(0);
  // The moment that matters: the pen moves after the box is hidden, but before it is drawn again.
  await aki.page.evaluate(() => {
    const boxes = document.querySelector<HTMLElement>('#boxes')!;
    const canvas = boxes.querySelector('canvas')!;
    let pointerId = 0;
    boxes.addEventListener('pointerdown', (e) => (pointerId = e.pointerId));
    new MutationObserver(() => {
      if (boxes.hidden) canvas.dispatchEvent(new PointerEvent('pointermove', { pointerId, clientX: 200, clientY: 200, bubbles: true }));
    }).observe(boxes, { attributes: true, attributeFilter: ['hidden'] });
  });
  await aki.page.mouse.move(box.x + 50, box.y + 50);
  await aki.page.mouse.down();
  // Go on moving after the box is gone.
  const end = Date.now() + 3000;
  for (let i = 0; Date.now() < end; i++) await aki.page.mouse.move(box.x + 50 + (i % 100), box.y + 80 + (i % 60));
  await aki.see('#main', 'Next');
  await aki.page.mouse.up();
  await aki.see('#writing figure:last-child svg', '');
  await aki.click('#main');
  await aki.see('#main', 'Submit');
  assert.deepEqual(problems, []);
});

test('submits what is written when the time runs out', async (t) => {
  const { open, problems } = await startQuiz(t, { deck, seconds: 5 });
  const [aki, ben, chika] = await Promise.all([open('Aki'), open('Ben'), open('Chika')]);
  for (const name of ['Aki', 'Ben', 'Chika']) await aki.see('#players', name);
  await aki.click('#main');
  await Promise.all([aki, ben].map((player) => player.see('#main', 'Submit')));
  await Promise.all([aki.write('山'), ben.write('川')]);
  await aki.see('#main', 'Next');
  assert.equal(await aki.text('#result'), 'Correct!');
  await aki.see('#players', /Aki\s*correct\s*1/);
  await ben.see('#result', 'Time is up.');
  for (const player of [aki, ben, chika]) {
    await player.see('#writing .correct figcaption', 'Aki');
    await player.see('figure:has-text("Ben") .read', 'read as 川');
    await player.see('figure:has-text("Chika")', 'No answer');
  }
  assert.equal(await ben.quiz.locator('#writing figure > button:visible').innerText(), '合ってるはず');
  const graded = [aki, ben, chika].map(({ received }) => received.filter(({ type }) => type === 'graded').length);
  assert.deepEqual(graded, [1, 1, 0]);
  assert.deepEqual(problems, []);
});

test('grades an answer that is submitted again at once', async (t) => {
  const { open } = await startQuiz(t, { deck, seconds: 20 });
  const aki = await open('Aki');
  await aki.see('#players', 'Aki');
  await aki.click('#main');
  await aki.see('#main', 'Submit');
  await aki.write('川');
  await aki.page.keyboard.press('Enter');
  await aki.write('山');
  await aki.page.keyboard.press('Enter');
  await aki.see('#result', 'Correct!');
  const sent = aki.sent.map((message) => JSON.parse(message).type).filter((type) => type === 'submit');
  assert.equal(sent.length, 2);
});

test('does not grade the same writing twice', async (t) => {
  const { open } = await startQuiz(t, { deck, seconds: 4 });
  const aki = await open('Aki');
  await aki.see('#players', 'Aki');
  await aki.click('#main');
  await aki.see('#main', 'Submit');
  await aki.write('川');
  await aki.click('#main');
  await aki.see('#result', 'Not quite. I read that as 川.');
  await aki.see('#main', 'Next');
  assert.equal(aki.received.filter(({ type }) => type === 'graded').length, 1);
  assert.equal(await aki.text('#clock'), '', 'no hurry for someone alone');
});

test('connects again if nothing comes once the time is up', async (t) => {
  const { open } = await startQuiz(t, { deck, seconds: 1 });
  const aki = await open('Aki');
  await aki.see('#players', 'Aki');
  await aki.click('#main');
  await aki.see('#main', 'Submit');
  aki.goQuiet();
  await aki.see('#clock', '0');
  assert.equal(await aki.text('#main'), 'Submit');
  await aki.see('#main', 'Next');
  assert.equal(aki.received.filter(({ type }) => type === 'welcome').length, 2);
});
