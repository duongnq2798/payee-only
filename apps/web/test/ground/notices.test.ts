import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { noticeOf, noticesOf, packageOf, packagesOfStyles } from '../../scripts/notices.ts';

const folder = mkdtempSync(join(tmpdir(), 'payeeonly-notices-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));
function made(name: string, about: object, licence?: string): string {
  const at = join(folder, name.replace('/', '+'));
  mkdirSync(at);
  writeFileSync(join(at, 'package.json'), JSON.stringify({ name, version: '1.0.0', ...about }));
  if (licence) writeFileSync(join(at, 'LICENSE.md'), licence);
  return at;
}

describe('the licences of others', () => {
  test.each([
    ['C:\\x\\node_modules\\.pnpm\\react@19\\node_modules\\react\\cjs\\react.js', 'C:/x/node_modules/.pnpm/react@19/node_modules/react'],
    ['/x/node_modules/@noble/hashes/esm/sha2.js?v=1', '/x/node_modules/@noble/hashes'],
    ['\0/x/node_modules/viem/a.js', '/x/node_modules/viem'],
    ['/x/apps/web/src/pages.ts', null],
  ])('%s belongs to %s', (id, its) => expect(packageOf(id)).toBe(its));

  test('a package without a licence text, or without a named licence, stops the build', () => {
    expect(() => noticeOf(made('no-text', { license: 'MIT' }))).toThrow('brings no licence text');
    expect(() => noticeOf(made('no-name', {}, 'All rights reserved'))).toThrow('names no licence');
  });
  test('the one exception says what is known of it, and no more', () => {
    expect(noticeOf(made('@rhea-finance/zcash-wallet-adapter', {}))).toMatchObject({ licence: 'none named', text: expect.stringContaining('pending a maintainer decision') });
  });
  test('the fonts and the base styles are named with their licences, each package once', () => {
    const text = noticesOf([...packagesOfStyles(), ...packagesOfStyles()]);
    expect(text.match(/^Licence: .*$/gm)).toEqual(['Licence: OFL-1.1', 'Licence: OFL-1.1', 'Licence: MIT']);
    for (const name of ['Host Grotesk', 'JetBrains Mono']) expect(text).toContain(`The ${name} Project Authors`);
  });
});
