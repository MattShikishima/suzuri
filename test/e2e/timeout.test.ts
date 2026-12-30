import assert from 'node:assert/strict';
import { test } from 'node:test';
import { startQuiz } from './quiz.ts';

const deck = [{ before: '高い', reading: 'やま', after: 'に登る', answers: ['山'], meaning: 'まわりより高い所' }];

test('someone who is still writing when the time runs out can go on', async (t) => {
  const { open, problems } = await startQuiz(t, { deck, seconds: 2 });
  const aki = await open('Aki');
  await aki.see('#players', 'Aki');
  await aki.click('#main');
  await aki.see('#main', 'Submit');
  const box = (await aki.quiz.locator('#boxes canvas').first().boundingBox())!;
  await aki.page.mouse.move(box.x + 50, box.y + 50);
  await aki.page.mouse.down();
  const end = Date.now() + 3000;
  for (let i = 0; Date.now() < end; i++) await aki.page.mouse.move(box.x + 50 + (i % 100), box.y + 80 + (i % 60));
  await aki.see('#main', 'Next');
  await aki.page.mouse.up();
  await aki.click('#main');
  await aki.see('#main', 'Submit');
  assert.deepEqual(problems, []);
});
