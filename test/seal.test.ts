import assert from 'node:assert/strict';
import { test } from 'node:test';
import { sealWith } from '../server/seal.ts';

const { seal, open } = sealWith('0123456789abcdef'.repeat(4));

test('seals the same thing the same way, and opens it again', () => {
  for (const text of ['123456789012345678', '高い【やま】に登る', '', 'x'.repeat(1_000_000)]) {
    const sealed = seal(text);
    assert.equal(open(sealed).toString(), text);
    assert.deepEqual(seal(text), sealed);
    assert.ok(!text || !sealed.includes(text));
  }
  assert.notDeepEqual(seal('1').subarray(16), seal('2').subarray(16));
});

test('opens nothing that was changed or sealed with another key', () => {
  const sealed = seal('123456789012345678');
  for (const at of [0, 20]) {
    const changed = Buffer.from(sealed);
    changed[at]! ^= 1;
    assert.throws(() => open(changed));
  }
  assert.throws(() => open(sealed.subarray(0, -1)));
  assert.throws(() => sealWith('f'.repeat(64)).open(sealed));
  for (const key of ['', 'f'.repeat(63), 'g'.repeat(64)]) assert.throws(() => sealWith(key), /STORE_KEY must have 64 hexadecimal digits/);
});
