import { afterEach, expect, test, vi } from 'vitest';
import { copyText } from '../../src/ground/copy.ts';

afterEach(() => vi.unstubAllGlobals());

test('true when the browser took the text', async () => {
  const writeText = vi.fn(async () => {});
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  expect(await copyText('0xb0Ea')).toBe(true);
  expect(writeText).toHaveBeenCalledWith('0xb0Ea');
});
test('false, and no error, when the browser refuses', async () => {
  vi.stubGlobal('navigator', { clipboard: { writeText: () => Promise.reject(new DOMException('Write permission denied.', 'NotAllowedError')) } });
  expect(await copyText('0xb0Ea')).toBe(false);
});
test('false, and no error, when the browser has no clipboard for this page', async () => {
  vi.stubGlobal('navigator', {});
  expect(await copyText('0xb0Ea')).toBe(false);
});
