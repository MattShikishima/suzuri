import assert from 'node:assert/strict';
import { test } from 'node:test';
import { gradeBoxes, untidy } from './helpers.ts';

test('accepts untidy 遅', async (t) => {
  for (const amount of [2, 4]) {
    let accepted = 0;
    for (let seed = 1; seed <= 50; seed++) {
      if ((await gradeBoxes([untidy('遅', seed, amount)], ['遅'])).answer) accepted++;
    }
    t.diagnostic(`untidiness ${amount}: accepted ${accepted} of 50`);
    assert.ok(accepted >= 45);
  }
});
