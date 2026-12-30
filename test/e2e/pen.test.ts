import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { startQuiz, type Player } from './quiz.ts';

const deck = [{ before: '高い', reading: 'やま', after: 'に登る', answers: ['山'], meaning: 'まわりより高い所' }];

/** Someone alone with a question, and ways to touch the boxes. */
async function startWriting(t: TestContext, size?: { width: number; height: number }) {
  const { open, problems } = await startQuiz(t, { deck, points: 9 });
  const aki = await open('Aki', size);
  await aki.see('#players', 'Aki');
  await aki.click('#main');
  await aki.see('#main', 'Submit');
  const devtools = await aki.page.context().newCDPSession(aki.page);
  const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd' | 'touchCancel', ...touchPoints: { x: number; y: number }[]) =>
    devtools.send('Input.dispatchTouchEvent', { type, touchPoints });
  return { aki, problems, touch };
}

/** Submit, and count the strokes in each box that has any. */
async function submit(aki: Player): Promise<number[]> {
  // The server ignores a second answer that comes sooner than this.
  await aki.page.waitForTimeout(600);
  await aki.click('#main');
  const { boxes } = JSON.parse(aki.sent.findLast((message) => message.includes('"submit"'))!) as { boxes: number[][][] };
  return boxes.map((box) => box.length);
}

test('a pen takes over from the palm, wherever that landed', async (t) => {
  const { aki, problems, touch } = await startWriting(t);
  const [first, second] = [await aki.box(0), await aki.box(1)];
  await touch('touchStart', { x: second.x + 80, y: second.y + 200 });
  await touch('touchMove', { x: second.x + 90, y: second.y + 230 });
  await aki.write('山');
  await touch('touchMove', { x: second.x + 100, y: second.y + 250 });
  await touch('touchEnd');
  // The palm lies down again between two strokes.
  await touch('touchStart', { x: first.x + 200, y: first.y + 200 });
  await touch('touchMove', { x: first.x + 150, y: first.y + 250 });
  await touch('touchEnd');
  assert.deepEqual(await submit(aki), [3]);
  assert.deepEqual(problems, []);
});

test('takes back what the palm wrote if the tablet ends its touch', async (t) => {
  const { aki, touch } = await startWriting(t);
  const { x, y } = await aki.box(0);
  await touch('touchStart', { x: x + 200, y: y + 200 });
  await touch('touchMove', { x: x + 150, y: y + 250 });
  await touch('touchCancel');
  await aki.write('二');
  assert.deepEqual(await submit(aki), [2]);
});

test('fingers can write where there is no pen, one at a time', async (t) => {
  const { aki, touch } = await startWriting(t);
  const { x, y } = await aki.box(0);
  await touch('touchStart', { x: x + 50, y: y + 50 });
  await touch('touchMove', { x: x + 90, y: y + 50 });
  await touch('touchMove', { x: x + 120, y: y + 50 }, { x: x + 200, y: y + 200 });
  await touch('touchEnd');
  await touch('touchStart', { x: x + 50, y: y + 90 });
  await touch('touchMove', { x: x + 90, y: y + 90 });
  await touch('touchEnd');
  assert.deepEqual(await submit(aki), [2]);
});

test('the other end of the pen erases strokes, and Undo brings back whatever went', async (t) => {
  const { aki, problems } = await startWriting(t);
  // Chrome's tools can't turn a pen around, so this makes the events themselves.
  const erase = (...points: [number, number][]) =>
    aki.quiz.locator('#boxes canvas').first().evaluate((canvas: HTMLCanvasElement, points) => {
      canvas.setPointerCapture = () => {};
      const { left, top, width } = canvas.getBoundingClientRect();
      const send = (type: string, [x, y]: [number, number], button: number) =>
        canvas.dispatchEvent(
          new PointerEvent(type, {
            pointerId: 77, pointerType: 'pen', button, buttons: 32, bubbles: true, cancelable: true,
            clientX: left + (x / 109) * width, clientY: top + (y / 109) * width,
          }),
        );
      send('pointerdown', points[0]!, 5);
      for (const point of points.slice(1)) send('pointermove', point, -1);
      send('pointerup', points.at(-1)!, 5);
    }, points);

  await aki.write('三二');
  assert.deepEqual(await submit(aki), [3, 2]);
  await aki.see('.box .read', 'read as 三');
  await erase([5, 5], [100, 5]);
  await aki.see('.box .read', 'read as 三');
  await aki.click('#undo');
  await aki.see('.box:nth-child(2) .read', /^$/);
  await aki.see('.box .read', 'read as 三');
  assert.deepEqual(await submit(aki), [3, 1], 'an eraser that hit nothing is not undone');

  // Down through the first two strokes of 三, too fast for any point to be on them.
  await erase([54, 10], [54, 70]);
  await aki.see('.box .read', /^$/);
  assert.deepEqual(await submit(aki), [1, 1]);
  await aki.click('#clear');
  await aki.click('#main');
  await aki.see('#result', 'Write something first.');
  await aki.click('#undo');
  assert.deepEqual(await submit(aki), [1, 1]);
  await aki.quiz.locator('.erase').first().click();
  await aki.click('#undo');
  await aki.click('#undo');
  assert.deepEqual(await submit(aki), [3, 1]);
  assert.deepEqual(problems, []);
});

test('a phone shows one large box, and the others to choose from', async (t) => {
  const { aki, problems, touch } = await startWriting(t, { width: 390, height: 700 });
  const width = async (index: number) => (await aki.quiz.locator('#boxes canvas').nth(index).boundingBox())!.width;
  assert.ok((await width(0)) > 300 && (await width(1)) < 60);
  const small = (await aki.quiz.locator('#boxes canvas').nth(1).boundingBox())!;
  await touch('touchStart', { x: small.x + 20, y: small.y + 20 });
  await touch('touchMove', { x: small.x + 30, y: small.y + 30 });
  await touch('touchEnd');
  assert.ok((await width(0)) < 60 && (await width(1)) > 300, 'touching a small box only makes it large');
  await aki.click('#add');
  assert.ok((await width(2)) > 300);
  await aki.write('山川');
  await aki.click('#main');
  await aki.see('#result', 'Not quite. I read that as 山川.');
  const { x, y } = (await aki.quiz.locator('#boxes canvas').first().boundingBox())!;
  await touch('touchStart', { x: x + 20, y: y + 20 });
  await touch('touchEnd');
  assert.ok((await width(0)) > 300, 'a finger can choose, though only the pen writes');
  await aki.click('#undo');
  assert.ok((await width(1)) > 300, 'shows what was undone');
  assert.deepEqual(await submit(aki), [3, 2]);
  assert.deepEqual(problems, []);
});
