import type { Store } from '@payeeonly/session';
import { getAddress } from 'viem';
import { expect, it } from 'vitest';
import { memoryKey, readMemory, writeMemory, type Memory } from '../src/memory.ts';

const KEY = memoryKey(false, getAddress('0x70997970c51812dc3a010c7d01b50e0d17dc79c8'));
function storeWith(first: string | null, keeps = true): Store {
  let value = first;
  return {
    get: () => value,
    set: (_k, v) => void (value = keeps ? v : value),
    remove: () => void (value = null),
    keys: () => (value === null ? [] : [KEY]),
    onChange: () => () => {},
  };
}

it('reads back what it wrote', () => {
  const s = storeWith(null);
  const m: Memory = { v: 1, done: { open: `0x${'ab'.repeat(32)}` }, waiting: { action: 'hand-over', at: 5, hash: null } };
  writeMemory(s, KEY, m);
  expect(readMemory(s, KEY)).toEqual(m);
});
it('says so when the browser keeps nothing, so that no wallet is asked', () => {
  expect(() => writeMemory(storeWith(null, false), KEY, { v: 1, done: {}, waiting: null })).toThrow('did not store');
});
it.each(['', '{', 'null', '{"v":2}', '{"v":1,"done":{"open":"0x12"},"waiting":null}', '{"v":1,"done":{},"waiting":{"action":"pay","at":1,"hash":null}}', '{"v":1,"done":{}}'])('takes nothing from an unreadable note: %s', (t) => {
  expect(readMemory(storeWith(t), KEY)).toBeNull();
});
it('keeps a rehearsal apart from a real run', () => {
  const a = getAddress('0x70997970c51812dc3a010c7d01b50e0d17dc79c8');
  expect(memoryKey(true, a)).not.toBe(memoryKey(false, a));
});
