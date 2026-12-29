import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gradeBoxes, untidy } from './helpers.ts';

test('rejects other kanji as 遅', async () => {
  for (const kanji of '達違遠遇避選送運進羊尸犀屋建起一') {
    for (let seed = 1; seed <= 5; seed++) {
      const result = await gradeBoxes([untidy(kanji, seed, 2)], ['遅']);
      assert.ok(!result.answer, `${kanji} was accepted`);
    }
  }
});
