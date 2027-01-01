// The parts of the button that need no page: reading the link, reading the answer of the shop, and when to ask again. How it
// looks and behaves in Chrome is checked by the drive in examples/storefront/drives.
import { USDT_BNB, encodePayLink } from '@zecpay/core';
import { parseUnits } from 'viem';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PayeeOnlyElement } from '../src/button.ts';
import { moment, readLink } from '../src/link.ts';
import { createPayment } from '../src/server.ts';
import { Watch, askStatus, readAnswer, type Answer } from '../src/watch.ts';
import { DEPLOYMENT } from './fake-node.ts';

const PAYEE = '0x000000000000000000000000000000000000dEaD';
const now = (): number => 1_800_000_000_000;

describe('the link', () => {
  const { link } = createPayment({ payee: PAYEE, amount: '48.5', reference: 'Đơn 7 ✓', now });
  it.each(['48.5', '5', '0.000000000000000001', '12.120', '500', '100.000000000000000000', '0.1'])('shows the amount %s as the server file writes it', (amount) => {
    const made = createPayment({ payee: PAYEE, amount, now });
    expect(readLink(made.link)).toEqual({ amount: made.payment.amount, expiry: made.payment.expiry * 1000 });
  });

  it('takes https and this computer, and the path of a simulation', () => {
    const hash = link.slice(link.indexOf('#'));
    for (const good of ['https://payeeonly.vercel.app/pay', 'http://localhost:5175/pay', 'http://127.0.0.1:5175/demo/pay']) expect(readLink(good + hash), good).not.toBeNull();
    for (const bad of ['http://shop.example/pay', 'javascript:alert(1)//pay', 'data:text/html,/pay', 'blob:https://a.example/pay', 'https://a@b.example/pay', 'https://b.example/pay?x=1', 'https://b.example/r', '/pay', ''])
      expect(readLink(bad + hash), bad).toBeNull();
  });

  it('reads nothing but the one way to write the terms', () => {
    const json = { c: 56, t: USDT_BNB, p: PAYEE, a: '5', e: 1_800_000_000, r: '', s: `0x${'1'.repeat(64)}` };
    const of = (o: unknown): string => `https://x.example/pay#v1.${Buffer.from(typeof o === 'string' ? o : JSON.stringify(o)).toString('base64url')}`;
    expect(readLink(of(json))).toEqual({ amount: '0.000000000000000005', expiry: 1_800_000_000_000 });
    for (const bad of [
      { ...json, c: 97 }, { ...json, t: PAYEE }, { ...json, a: 5 }, { ...json, a: '' }, { ...json, a: '0' }, { ...json, a: '05' }, { ...json, a: ['5'] }, { ...json, e: 0 }, { ...json, e: '1' }, { ...json, e: 9e12 },
      { ...json, p: '0x1' }, { ...json, s: 'x' }, { ...json, r: 1 }, { ...json, x: 1 }, { t: json.t, c: 56, p: json.p, a: '5', e: 1, r: '', s: json.s }, 'null', '[]', '{', JSON.stringify(json, null, 1),
    ]) expect(readLink(of(bad)), JSON.stringify(bad)).toBeNull();
    for (const bad of [`${link}.x`, `${link}%20`, link.replace('#v1', '#v2'), link.split('#')[0]!]) expect(readLink(bad), bad).toBeNull();
  });

  it('agrees with the library over random links', () => {
    for (let i = 0; i < 200; i++) {
      const amount = BigInt(Math.ceil(Math.random() * 1e15)) * BigInt(Math.ceil(Math.random() * 1e6));
      const at = Math.ceil(Math.random() * 8.64e12);
      const got = readLink(encodePayLink('https://x.example', { chainId: 56, token: USDT_BNB, payee: PAYEE, amount, expiry: BigInt(at), reference: 'ö'.repeat(i % 70), salt: `0x${'ab'.repeat(32)}` }, DEPLOYMENT))!;
      expect(parseUnits(got.amount, 18)).toBe(amount);
      expect(got.amount).toMatch(/^\d+\.\d{2,}$/);
      expect(got.expiry).toBe(at * 1000);
    }
  });

  it('writes the time as the pay page does, or in a language', () => {
    expect(moment(Date.UTC(2027, 8, 5, 9, 5), '')).toBe('5 Sep 2027, 09:05 UTC');
    expect(moment(Date.UTC(2027, 8, 5, 9, 5), 'de')).toBe('05.09.2027, 09:05 UTC');
    expect(moment(Date.UTC(2027, 8, 5, 9, 5), 'no language')).toBe('5 Sep 2027, 09:05 UTC');
  });
});

describe('the answer of the shop', () => {
  it('is one of six words and a truth value, or unread', () => {
    for (const state of ['open', 'part', 'arrived', 'paid', 'overpaid', 'unread'] as const) expect(readAnswer({ state, expired: true, more: 1 })).toEqual({ state, expired: true });
    for (const bad of [null, 1, 'paid', [], {}, { state: 'paid' }, { state: 'paid', expired: 'false' }, { state: 'PAID', expired: false }, { state: ['paid'], expired: false }, { state: 'toString', expired: false }]) {
      expect(readAnswer(bad), JSON.stringify(bad)).toEqual({ state: 'unread', expired: false });
    }
  });

  const fetched = (body: BodyInit | null, init?: ResponseInit): ReturnType<typeof vi.fn> => {
    const f = vi.fn(async () => new Response(body, init));
    vi.stubGlobal('fetch', f);
    return f;
  };
  afterEach(() => vi.unstubAllGlobals());

  it('is asked from the same origin, without a detour or a memory', async () => {
    const f = fetched('{"state":"paid","expired":false}');
    const { signal } = new AbortController();
    expect(await askStatus('https://shop.example/status', signal)).toEqual({ state: 'paid', expired: false });
    expect(f).toHaveBeenCalledWith('https://shop.example/status', { signal, mode: 'same-origin', redirect: 'error', cache: 'no-store', headers: { accept: 'application/json' } });
  });

  it('is unreachable for an error of the server, and unread for a body that is too long or no JSON', async () => {
    const { signal } = new AbortController();
    fetched('{"state":"paid","expired":false}', { status: 500 });
    expect(await askStatus('/x', signal)).toBeNull();
    for (const body of ['', '<html>', `{"state":"paid","expired":false,"x":"${'x'.repeat(2000)}"}`]) {
      fetched(body);
      expect(await askStatus('/x', signal)).toEqual({ state: 'unread', expired: false });
    }
  });
});

describe('when it asks', () => {
  beforeEach(() => void vi.useFakeTimers({ now: 0 }));
  afterEach(() => void vi.useRealTimers());

  function setup(answer: Answer = { state: 'open', expired: false }, until = 1e15) {
    const t = { answer, asked: [] as number[], told: [] as Array<[Answer, boolean]>, visible: true, hang: false, signals: [] as AbortSignal[] };
    const watch = new Watch(
      async (signal) => {
        t.asked.push(Date.now() / 1000);
        t.signals.push(signal);
        if (t.hang) await new Promise(() => {});
        return t.answer;
      },
      (a, stopped) => void t.told.push([a, stopped]),
      () => t.visible,
      until,
    );
    return { t, watch, pass: (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000) };
  }

  it('once when it appears, and then every minute while nobody has pressed: the order can be paid in another window', async () => {
    const { t, watch, pass } = setup();
    watch.ask();
    await pass(299);
    expect(t.asked).toEqual([0, 60, 120, 180, 240]);
    t.answer = { state: 'arrived', expired: false };
    await pass(17);
    expect(t.asked.slice(5)).toEqual([300, 315]);
    t.answer = { state: 'paid', expired: false };
    await pass(4 * 3600);
    expect(t.asked.length).toBe(8);
    const open = setup();
    open.watch.ask();
    await open.pass(4 * 3600);
    expect(open.t.asked.length).toBe(181);
    expect(open.t.told.at(-1)).toEqual([{ state: 'open', expired: false }, true]);
  });

  it('at once when the time to pay is over, also after it has stopped', async () => {
    const { t, watch, pass } = setup(undefined, 90_000);
    watch.ask();
    await pass(95);
    expect(t.asked).toEqual([0, 60, 91]);
    const late = setup(undefined, 95 + 5 * 3600 * 1000);
    late.watch.ask();
    await late.pass(3 * 3600 + 600);
    const before = late.t.asked.length;
    late.t.answer = { state: 'open', expired: true };
    await late.pass(2 * 3600);
    expect(late.t.asked.length).toBe(before + 1);
    expect(late.t.told.at(-1)![0]).toEqual({ state: 'open', expired: true });
  });

  it('not at once for a time that is further away than a timer of the browser can wait', async () => {
    const { t, watch, pass } = setup(undefined, 90 * 24 * 3600 * 1000);
    watch.ask();
    await pass(30);
    expect(t.asked).toEqual([0]);
  });

  it('after a press: every 5 seconds at first, then slower, and after three hours no more until it is told to', async () => {
    const { t, watch, pass } = setup();
    watch.ask();
    await pass(1);
    watch.press();
    await pass(4 * 3600);
    expect(t.asked.slice(0, 4)).toEqual([0, 6, 11, 16]);
    const gaps = t.asked.slice(1).map((at, i) => at - t.asked[i]!);
    expect(gaps.every((g, i) => i === 0 || g >= gaps[i - 1]! || g >= 5)).toBe(true);
    expect(gaps.at(-1)).toBe(60);
    expect(t.asked.length).toBeLessThan(300);
    expect(t.asked.at(-1)).toBeLessThanOrEqual(3 * 3600 + 61);
    expect(t.told.at(-1)).toEqual([{ state: 'open', expired: false }, true]);
    const before = t.asked.length;
    watch.again();
    await pass(5);
    expect(t.asked.length).toBe(before + 2);
    expect(t.told.at(-1)![1]).toBe(false);
  });

  it.each([{ state: 'arrived', expired: false }, { state: 'part', expired: false }, { state: 'unread', expired: false }, null] as Answer[])('without a press while it is %j', async (answer) => {
    const { t, watch, pass } = setup(answer);
    watch.ask();
    await pass(12);
    expect(t.asked).toEqual([0, 5, 10]);
  });

  it.each(['paid', 'overpaid'] as const)('never again once it is %s', async (state) => {
    const { t, watch, pass } = setup({ state, expired: true });
    watch.press();
    watch.ask();
    await pass(3600);
    watch.ask();
    await pass(3600);
    expect(t.asked).toEqual([0]);
  });

  it('not while the page is hidden, and at once when it is seen again', async () => {
    const { t, watch, pass } = setup();
    watch.ask();
    watch.press();
    await pass(1);
    t.visible = false;
    watch.hidden();
    await pass(600);
    expect(t.asked).toEqual([0]);
    t.visible = true;
    watch.ask();
    expect(t.asked).toEqual([0, 601]);
  });

  it('one question at a time, each with a limit', async () => {
    const { t, watch, pass } = setup();
    t.hang = true;
    watch.ask();
    watch.press();
    for (let i = 0; i < 10; i++) watch.ask();
    await pass(19);
    expect(t.asked).toEqual([0]);
    expect(t.told).toEqual([]);
    await pass(2);
    expect(t.signals[0]!.aborted).toBe(true);
    expect(t.told).toEqual([[null, false]]);
  });

  it('nothing after it was ended, and a late answer is not told', async () => {
    const { t, watch, pass } = setup();
    watch.press();
    watch.ask();
    watch.end();
    expect(t.signals[0]!.aborted).toBe(true);
    await pass(3600);
    watch.ask();
    watch.again();
    await pass(10);
    expect(t.asked).toEqual([0]);
    expect(t.told).toEqual([]);
  });
});

it('can be imported where there is no page, as in a server that renders one', () => {
  expect(typeof PayeeOnlyElement).toBe('function');
});
