import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compact } from '../server/compact.ts';

test('drops detail but keeps the shape and both ends', () => {
  const line = Array.from({ length: 1001 }, (_, i) => [i / 1000, 0.123456]).flat();
  const [[stroke]] = compact([[line]]) as [[number[]]];
  assert.ok(stroke.length < 180, `${stroke.length} numbers`);
  assert.deepEqual(stroke.slice(0, 2), [0, 0.123]);
  assert.deepEqual(stroke.slice(-2), [1, 0.123]);
  for (let i = 2; i < stroke.length; i += 2) assert.ok(stroke[i]! - stroke[i - 2]! < 0.02);
  assert.deepEqual(compact([[[0.5, 0.5]]]), [[[0.5, 0.5]]], 'a dot');
});

test('limits the size of a flood of points', () => {
  const zigzag = Array.from({ length: 40_000 }, (_, i) => i % 2);
  const size = JSON.stringify(compact(Array(5).fill([zigzag, zigzag]))).length;
  assert.ok(size < 100_000, `${size} characters`);
});
