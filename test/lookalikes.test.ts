import assert from 'node:assert/strict';
import { test } from 'node:test';
import { grade } from '../server/grade.ts';
import { known, untidy } from './helpers.ts';

test('rejects other kanji as 遅', () => {
  for (const kanji of '達違遠遇避選送運進羊尸犀屋建起一') {
    for (let seed = 1; seed <= 5; seed++) {
      const result = grade([untidy(kanji, seed, 2)], ['遅'], known);
      assert.ok(!result.answer, `${kanji} was accepted`);
    }
  }
});
