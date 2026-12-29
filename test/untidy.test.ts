import assert from 'node:assert/strict';
import { test } from 'node:test';
import { grade } from '../server/grade.ts';
import { known, untidy } from './helpers.ts';

test('accepts untidy 遅', (t) => {
  for (const amount of [2, 4]) {
    const accepted = Array.from({ length: 50 }, (_, seed) =>
      grade([untidy('遅', seed + 1, amount)], ['遅'], known),
    ).filter((result) => result.answer).length;
    t.diagnostic(`untidiness ${amount}: accepted ${accepted} of 50`);
    assert.ok(accepted >= 45);
  }
});
