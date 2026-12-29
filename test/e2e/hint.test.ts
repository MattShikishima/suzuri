import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { formatResults } from '../../server/discord.ts';
import { model } from '../helpers.ts';
import { startQuiz, type Player } from './quiz.ts';

const deck = [{ before: '', reading: 'さんりんしゃ', after: 'をこぐ', answers: ['三輪車'], meaning: '乗り物' }];

/** Wait until each box shows this many strokes of 三輪車 in the colour of a hint. */
async function seeGuide(player: Player, expected: number[]): Promise<void> {
  // Halfway points too, as the ends of a stroke often lie on others.
  const models = [...'三輪車'].map((kanji) =>
    model(kanji).map((line) => line.flatMap(([x, y], i) => {
      const [nextX, nextY] = line[i + 1] ?? [x, y];
      return [[x, y], [(x + nextX) / 2, (y + nextY) / 2]] as const;
    })),
  );
  const count = () =>
    player.quiz.locator('#boxes canvas').evaluateAll(
      (canvases, models) =>
        (canvases as HTMLCanvasElement[]).map((canvas, box) => {
          const isGuide = ([x, y]: readonly [number, number]) => {
            const at = (value: number) => Math.round((value / 109) * canvas.width);
            const [red, green, blue] = canvas.getContext('2d')!.getImageData(at(x), at(y), 1, 1).data;
            // Lighter than ink, darker than paper, and not the colour of the centre lines.
            return red! > 120 && red! < 200 && Math.max(red!, green!, blue!) - Math.min(red!, green!, blue!) < 30;
          };
          return models[box]!.filter((stroke) => stroke.every(isGuide)).length;
        }),
      models,
    );
  let now: number[] = [];
  for (let i = 0; i < 40; i++) {
    now = await count();
    if (String(now) === String(expected)) return;
    await sleep(50);
  }
  assert.deepEqual(now, expected);
}

test('a hint guides only the player who asked, and the scores mention it', async (t) => {
  const { open, results, problems } = await startQuiz(t, { deck, discord: true });
  const aki = await open('Aki');
  await aki.see('#players', 'Aki');
  const ben = await open('Ben');
  await aki.see('#players', 'Ben');
  assert.ok(await aki.quiz.locator('#hint').isDisabled(), 'nothing to write yet');
  await aki.click('#main');
  await ben.see('#main', 'Submit');

  await aki.click('#hint');
  await seeGuide(aki, [1, 5, 3]);
  await aki.click('#hint');
  await seeGuide(aki, [2, 10, 5]);
  await aki.see('#hint:disabled', 'Hint');
  await seeGuide(ben, [0, 0]);
  assert.ok(await ben.quiz.locator('#hint').isEnabled());
  assert.ok(ben.received.length);
  assert.doesNotMatch(JSON.stringify(ben.received), /"(boxes|strokes)"/);
  const sent = aki.received.filter((message) => message.type === 'hint');
  assert.deepEqual(sent.map(({ boxes }) => boxes.map((strokes) => strokes.length)), [[1, 5, 3], [2, 10, 5]]);

  await aki.write('三輪車');
  // Ink on top of every stroke of the guide.
  await seeGuide(aki, [0, 0, 0]);
  await aki.click('#undo');
  await aki.click('.box:nth-child(2) .erase');
  await aki.click('#clear');
  await seeGuide(aki, [2, 10, 5]);
  await aki.click('#main');
  await aki.see('#result', 'Write something first.');
  await aki.page.locator('iframe').evaluate((frame) => (frame.style.width = '900px'));
  await seeGuide(aki, [2, 10, 5]);
  await aki.page.reload();
  await seeGuide(aki, [2, 10, 5]);
  await aki.see('#hint:disabled', 'Hint');

  await aki.write('三輪車');
  await aki.quiz.locator('#give-up').focus();
  await aki.page.keyboard.press('Enter');
  await aki.see('#result', 'Correct! 三輪車');
  await ben.see('#players', /Aki\s*correct, with a hint\s*1/);
  await ben.click('#hint');
  await seeGuide(ben, [1, 5, 3]);
  await ben.click('#give-up');
  for (const player of [aki, ben]) {
    await player.see('#main', 'Next');
    await player.see('#players', /Aki\s*correct, with a hint\s*1/);
    await player.see('figure:has-text("Ben")', 'No answer');
    assert.equal(await player.quiz.locator('figure:has-text("Aki") polyline').count(), 3 + 15 + 7);
  }

  await aki.click('#main');
  await ben.click('#main');
  await ben.see('#main', 'Submit');
  await ben.see('#hint:enabled', 'Hint');
  await seeGuide(ben, [0, 0]);
  await ben.write('三輪車');
  await ben.click('#main');
  await aki.see('#players', /Ben\s*correct\s*1/);
  await aki.click('#hint');
  await seeGuide(aki, [1, 5, 3]);
  await aki.click('#end');
  await aki.see('#result', 'Aki and Ben won with 1.');
  await seeGuide(aki, [0, 0, 0]);
  const posted = formatResults(results[0]!);
  assert.match(posted, /^1\. <@Aki>: 1 \(1 with a hint\)$/m);
  assert.match(posted, /^1\. <@Ben>: 1$/m);
  assert.match(posted, /<@Aki>💡\n.*<@Ben>$/);
  assert.deepEqual(problems, []);
});
