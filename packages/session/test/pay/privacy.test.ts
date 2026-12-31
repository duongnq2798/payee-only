// What never leaves the wallet, and what goes out and when (docs/SESSION.md section 2).
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, test, vi } from 'vitest';
import { LIMITS } from '../../src/config.js';
import { walletWords } from '../../src/rules.js';
import { settled } from '../clock.js';
import { DECLINE, MINE, SHIELDED, TXID, tAddress, walletError, world, type World } from './world.js';

const plain = (v: unknown): string => JSON.stringify(v, (_k, x: unknown) => (typeof x === 'bigint' ? `${x}` : x));
/** Every snapshot of a session, and what its browser stores, as text. */
function watch(w: World): () => string {
  const seen = [plain(w.snap())];
  w.session.subscribe(() => seen.push(plain(w.snap())));
  return () => `${seen.join('\n')}\n${[...w.browser.data].join('\n')}`;
}
/** The shielded address, any longer piece of it, the balances and the maximum of the fakes. */
const SECRETS = [SHIELDED, SHIELDED.slice(0, 12), SHIELDED.slice(20, 40), '7.654321', '7654321', '8.765432', '8765432', '6.543219', '6543219'];
function secretWallet(w: World): void {
  w.balance = async () => ({ transparent: '8.765432', shielded: '7.654321', available: '7.654321' });
  w.maximum = async () => ({ maxAmount: '6.543219', fee: '0.0001' });
}
const expectNone = (text: string): void => SECRETS.forEach((s) => expect(text).not.toContain(s));

describe('P1 shielded address, balance, maximum', () => {
  test('P1 none of them is in a snapshot or in the store, from the start to the receipt', async () => {
    const w = world();
    secretWallet(w);
    const all = watch(w);
    await w.ready();
    // The wallet has transparent funds, so its address has a history (P6).
    w.session.acceptHistory(true);
    await w.session.pay();
    await w.clock.advance(LIMITS.pollMs);
    w.pay('sent');
    expect(w.count('wallet.balance')).toBe(1);
    expect(all()).toContain(MINE);
    expectNone(all());
  });

  const leaks: Array<[string, string]> = [
    ['the address', `Cannot spend from ${SHIELDED}`],
    ['the address behind a word', `account=${SHIELDED}`],
    ['the address in capital letters', `Cannot spend from ${SHIELDED.toUpperCase()}`],
    ['the address in groups', `Cannot spend from ${(SHIELDED.match(/.{1,4}/g) as string[]).join(' ')}`],
    ['the balance', 'Insufficient funds: have 7.654321 ZEC, need 9 ZEC'],
    ['the balance in zatoshi', 'Insufficient funds: 765432100 available'],
    ['the maximum', 'The maximum is 6.543219ZEC'],
  ];
  test.each(leaks)('P1 an error of the wallet that names %s is cut, wherever it comes up', async (_name, text) => {
    for (const where of ['account', 'connect', 'maximum', 'balance', 'send'] as const) {
      const w = world();
      const all = watch(w);
      const fail = async (): Promise<never> => {
        throw walletError(text, -32603);
      };
      if (where === 'account') w.accountAnswer = fail;
      if (where === 'connect') w.connectAnswer = fail;
      if (where === 'maximum' || where === 'balance' || where === 'send') w[where] = fail;
      await w.ready();
      await w.session.pay();
      await settled();
      const shown = all();
      expectNone(shown);
      expectNone(shown.toLowerCase());
      expect(shown).not.toMatch(/synt|hetic|0shi|elded/);
    }
  });

  test('P1 an answer that is the shielded address in place of a transaction id is not shown', async () => {
    const w = world();
    const all = watch(w);
    w.send = async () => SHIELDED;
    await w.ready();
    await w.session.pay();
    w.pay('unclear');
    expectNone(all());
  });

  test('P1 the plain words of an error stay readable', () => {
    expect(walletWords(new Error('Wait for Zcash sync to finish and try again.'))).toBe('Wait for Zcash sync to finish and try again');
    expect(walletWords(new Error('Insufficient funds: have 0.05 ZEC, need 1 ZEC'))).toBe('Insufficient funds: have … ZEC, need … ZEC');
    expect(walletWords(new Error(`${SHIELDED}`))).toBe('no reason that can be shown');
    expect(walletWords(undefined)).toBe('undefined');
  });
});

describe('P2 the refund address', () => {
  test('P2 goes to no outside service before the terms of use are accepted', async () => {
    const w = world();
    w.account = MINE;
    w.session.start();
    await w.clock.advance(5000);
    w.session.useRefundAddress(tAddress(8), true);
    await w.session.refreshQuote();
    await w.session.pay();
    await settled();
    expect(w.count('history')).toBe(0);
    expect(w.count('route.quote')).toBe(0);
    w.session.acceptTerms(true);
    await settled();
    expect(w.count(`history ${tAddress(8)}`)).toBe(1);
    expect(w.count('route.quote dry')).toBe(1);
  });

  test('P2 and to none after the acceptance was taken back', async () => {
    const w = world();
    await w.ready();
    w.session.acceptTerms(false);
    const before = w.calls.length;
    await w.clock.advance(3 * LIMITS.quoteRefreshMs);
    expect(w.calls.slice(before).filter((c) => c.startsWith('route.quote') || c.startsWith('history'))).toEqual([]);
    expect(w.snap().quote).toEqual({ at: 'none' });
  });
});

describe('P3 no server of ours, no console', () => {
  test('P3 a whole payment uses the ports and nothing else', async () => {
    const used: string[] = [];
    const spies = [
      ...(['log', 'info', 'warn', 'error', 'debug'] as const).map((k) => vi.spyOn(console, k).mockImplementation(() => void used.push(`console.${k}`))),
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => (used.push('fetch'), new Response())),
      vi.spyOn(globalThis, 'setTimeout').mockImplementation((() => used.push('setTimeout')) as never),
      vi.spyOn(Date, 'now').mockImplementation(() => (used.push('Date.now'), 0)),
    ];
    try {
      const w = world();
      await w.ready();
      w.send = async () => {
        throw DECLINE();
      };
      await w.session.pay();
      w.send = async () => TXID;
      await w.session.pay();
      w.status = async () => ({ status: 'FAILED', swapDetails: {} });
      await w.clock.advance(LIMITS.pollMs);
      expect(w.pay('sent').track.stage).toBe('failed');
    } finally {
      spies.forEach((s) => s.mockRestore());
    }
    expect(used).toEqual([]);
  });

  test('P3 only src/browser and src/sim touch a browser global', () => {
    const src = new URL('../../src/', import.meta.url);
    const names = readdirSync(src, { recursive: true, encoding: 'utf8' }).map((f) => f.replaceAll('\\', '/'));
    const files = names.filter((f) => f.endsWith('.ts') && !/^(browser|sim)\//.test(f)).map((f) => new URL(f, src));
    expect(files.length).toBeGreaterThan(20);
    for (const f of files) {
      const code = readFileSync(f, 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      // A use, and not the word in a sentence: a text may say "window".
      const used = /\b(globalThis|window|document|localStorage|sessionStorage|navigator|crypto|console|fetch|setTimeout|setInterval|XMLHttpRequest|WebSocket)(\.\w|\(|\[)|Date\.now|new Date\(\)/;
      expect(used.exec(code)?.[0] ?? null, f.pathname).toBeNull();
    }
  });
});

describe('T1 remote values and errors', () => {
  const HOSTILE = `synthetic \u202E${'long '.repeat(60)}\u0007`;
  test('T1 a hostile text of any service is cut and written out, and nothing escapes an action', async () => {
    const w = world();
    const all = watch(w);
    const fail = async (): Promise<never> => {
      throw new Error(HOSTILE);
    };
    await w.ready();
    w.quoteFails = () => new Error(HOSTILE);
    await w.session.pay();
    expect(w.pay('idle').notice?.text).toContain('\\u202E');
    w.quoteFails = null;
    w.send = fail;
    await w.session.pay();
    w.status = fail;
    w.zcashTx = fail;
    w.ports.bnb.getChainId = fail;
    w.submit = fail;
    await w.session.checkNow();
    expect(await w.session.useTxid(TXID)).toBeNull();
    await w.session.checkNow();
    expect(w.pay('sent').track.error).toContain('synthetic');
    const shown = JSON.parse(`[${plain(all())}]`)[0] as string;
    expect(shown).not.toContain('\u202E');
    expect(shown).not.toContain('\u0007');
    expect(shown).not.toContain('long '.repeat(20));
  });

  test('T1 ports that throw at once, answer nothing or answer nonsense end in notes', async () => {
    const nonsense: Array<() => any> = [() => { throw new Error('at once'); }, async () => undefined, async () => 5, async () => [[]], async () => ({}), () => undefined];
    for (const answer of nonsense) {
      const w = world();
      w.account = MINE;
      Object.assign(w.ports.route, { tokens: answer });
      Object.assign(w.ports.wallet, { balance: answer });
      w.ports.history = answer;
      w.ports.bridge = answer as never;
      await w.ready();
      expect(w.snap().bridge.at).toBe('unread');
      w.session.acceptHistory(true);
      expect(w.codes()).toEqual([]);
      Object.assign(w.ports.wallet, { maximum: answer, detect: answer });
      await w.session.pay({ acceptUnreadMaximum: true });
      w.pay('sent');
      Object.assign(w.ports.route, { status: answer, submitDeposit: answer });
      Object.assign(w.ports.zcash[0] as object, { getTx: answer });
      Object.assign(w.ports.bnb, { readContract: answer, getCode: answer });
      w.session.retry();
      await w.session.checkNow();
      await settled();
      expect(w.pay('sent').track.stage).toBe('sent');

      const x = world();
      Object.assign(x.ports.wallet, { account: answer, connect: answer });
      Object.assign(x.ports.route, { quote: answer });
      await x.ready();
      await x.session.pay();
      x.pay('idle');
    }
  });

  test('T1 a listener that throws does not stop a payment', async () => {
    const w = world();
    w.session.subscribe(() => {
      throw new Error('a screen that fails');
    });
    await w.ready();
    await w.session.pay();
    expect(w.record()?.attempts[0]?.txid).toBe(TXID);
  });
});

describe('T3 a simulation', () => {
  test('T3 says so in every snapshot and keeps its data apart', async () => {
    const w = world({ simulated: true });
    const flags = [w.snap().simulated];
    w.session.subscribe(() => flags.push(w.snap().simulated));
    await w.ready();
    await w.session.pay();
    w.pay('sent');
    expect(flags.length).toBeGreaterThan(5);
    expect(new Set(flags)).toEqual(new Set([true]));
    expect([...w.browser.data.keys()].sort()).toEqual([w.key, 'payeeonly.sim.v1.terms']);
    expect(w.key).toMatch(/^payeeonly\.sim\.v1\.pay\./);
    const real = world({ browser: w.browser });
    await real.ready();
    expect(real.snap().simulated).toBe(false);
    expect(real.codes()).toEqual([]);
    real.pay('idle');
  });
});

describe('T5 a request out of a simulation', () => {
  test('T5 is refused over real ports before any service is asked, and no action changes that', async () => {
    for (const reference of ['[simulation] Invoice 7', '[simulation]']) {
      const w = world({ reference });
      w.account = MINE;
      const reads = vi.spyOn(w.ports.bnb, 'getCode');
      await w.ready();
      await w.session.pay();
      w.session.retry();
      await w.clock.advance(3 * LIMITS.quoteRefreshMs);
      expect(w.snap().chain).toMatchObject({ at: 'blocked', why: { code: 'SIMULATED_REQUEST' }, invoice: null });
      expect(w.codes()).toEqual(['SIMULATED_REQUEST']);
      expect([w.calls, reads.mock.calls]).toEqual([[], []]);
      expect(w.browser.data.size).toBe(0);
    }
  });

  test('T5 is paid over simulated ports, and a mark inside a reference is only a text', async () => {
    for (const o of [{ simulated: true, reference: '[simulation] Invoice 7' }, { reference: 'Invoice [simulation]' }]) {
      const w = world(o);
      await w.ready();
      expect(w.codes()).toEqual([]);
    }
  });
});
