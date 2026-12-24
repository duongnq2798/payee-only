import { LIMITS, type BookSnapshot, type Note, type SettleSnapshot, type SettleView } from '@payeeonly/session';
import { MULTICALL3 } from '@zecpay/core';
import { describe, expect, test } from 'vitest';
import { DEPLOYMENT } from '../../src/ground/deployment.ts';
import { bnbTx } from '../../src/ground/links.ts';
import { Settle, settlesHere, type Settling } from '../../src/shared/index.ts';
import { noticeHead, settlePlace, type SettlePlace, type SettleWhat } from '../../src/shared/settling.ts';
import { settled, waiting } from '../../src/shared/stages.ts';
import { htmlOf } from '../kit/html.ts';

type Entry = BookSnapshot['entries'][number];
const w = await waiting(3);
const list = await w.list();
const [a, b, c, open] = ['Server rent, January', 'Logo, second half', 'Hosting', 'Translation of one page'].map((name) => list.find((e) => e.terms.reference.endsWith(name))) as [Entry, Entry, Entry, Entry];
const [start] = await settled(w.at, []);
if (!start) throw new Error('no snapshot');
const HASH = `0x${'5e'.repeat(32)}` as const;
const NOTICE: Note = { code: 'DECLINED', text: 'You declined it in the wallet. Nothing was sent.' };
const WALLETS = [...start.wallets, { id: 'second', label: 'Second wallet' }];

const at = (settle: SettleView, about: readonly Entry[] = [], more: Partial<SettleSnapshot> = {}): Settling => ({
  snapshot: { ...start, settle, settling: settle.at === 'idle' ? [] : about.map((e) => e.invoiceId), ...more },
  pressed: about,
  settle: () => {},
  pick: () => {},
  reset: () => {},
});
const IDLE: SettleView = { at: 'idle', notice: null };
const paidNow = (e: Entry): Entry => ({ ...e, state: e.state && { ...e.state, totalPaid: e.terms.amount, pending: 0n, status: 'paid' } });
const resultOf = (e: Entry, swept: bigint | null = e.terms.amount) => ({ invoiceId: e.invoiceId, swept, totalPaid: e.terms.amount });

const One = (e: Entry, on: 'requests' | 'r' = 'requests'): SettleWhat => ({ on, request: e });
const All = (requests: readonly Entry[] = list): SettleWhat => ({ on: 'requests', requests });
/** What stands at a place: the button or the sentence, and the words around it. */
const row = (p: SettlePlace | null): string | null => p && ('text' in p.action ? `"${p.action.text}"` : [p.action.label, p.action.busy && `busy: ${p.action.busy}`, p.action.off && `off: ${p.action.off}`].filter(Boolean).join(', '));
const words = (s: Settling, what: SettleWhat): string => htmlOf(<Settle at={s} {...what} />).words.replaceAll('\u00a0', ' ');
const COST = 'Your wallet needs a little BNB for the network fee. Anyone may press it, and the money can only go to the payee.';

/** The table "Settling" of docs/WEB.md, for one request and for all that wait. */
/** The same in the world that is not simulated, where a transaction has a link. */
const real = (s: Settling): Settling => ({ ...s, snapshot: { ...s.snapshot, simulated: false } });

const ROWS: Array<[name: string, s: Settling, what: SettleWhat, action: string, says: string]> = [
  ['no wallet, on the list', at(IDLE, [], { wallets: [], picked: null }), One(a), '"No wallet for BNB Chain in this browser"', 'Anyone with a wallet for BNB Chain can settle. Add the request from its link in the browser of your wallet.'],
  ['no wallet, on a receipt', at(IDLE, [], { wallets: [], picked: null }), One(a, 'r'), '"No wallet for BNB Chain in this browser"', 'Anyone with a wallet for BNB Chain can settle. Open this receipt in the browser of your wallet.'],
  ['no wallet, all', at(IDLE, [], { wallets: [], picked: null }), All(), '"No wallet for BNB Chain in this browser"', 'Anyone with a wallet for BNB Chain can settle.'],
  ['several wallets, none picked', at(IDLE, [], { wallets: WALLETS, picked: null }), One(a), 'Settle to the payee, off: Choose a wallet', 'Second wallet'],
  ['several wallets, none picked, all', at(IDLE, [], { wallets: WALLETS, picked: null }), All(), 'Settle 3 requests, off: Choose a wallet', 'Second wallet'],
  ['idle', at(IDLE), One(a), 'Settle to the payee', COST],
  ['idle, all', at(IDLE), All(), 'Settle 3 requests', 'the money can only go to the payee of each request.'],
  ['idle with a notice', at({ at: 'idle', notice: NOTICE }, [a]), One(a), 'Settle to the payee', NOTICE.text],
  ['idle with a notice, all', at({ at: 'idle', notice: NOTICE }, [a, b, c]), All(), 'Settle 3 requests', NOTICE.text],
  ['preparing', at({ at: 'preparing' }, [a]), One(a), 'Settle to the payee, busy: Getting ready', 'Leave'],
  ['preparing, all', at({ at: 'preparing' }, [a, b, c]), All(), 'Settle 3 requests, busy: Getting ready', 'Leave'],
  ['wallet', at({ at: 'wallet', askedAt: 0 }, [a]), One(a), 'Settle to the payee, busy: Answer in your wallet', 'Your wallet shows a call to the contract of this app, '],
  ['wallet, all', at({ at: 'wallet', askedAt: 0 }, [a, b, c]), All(), 'Settle 3 requests, busy: Answer in your wallet', 'Your wallet shows a call to Multicall3, '],
  ['confirming', at({ at: 'confirming', hash: HASH }, [a]), One(a), 'Settle to the payee, busy: Waiting for BNB Chain', '0x5e5e…5e5e'],
  ['confirming, all', at({ at: 'confirming', hash: HASH }, [a, b, c]), All(), 'Settle 3 requests, busy: Waiting for BNB Chain', '0x5e5e…5e5e'],
  ['done', at({ at: 'done', hash: HASH, results: [resultOf(a)] }, [a]), One(paidNow(a)), '"Settled"', '48.50 USDT moved to the payee.'],
  ['done, nothing was left', at({ at: 'done', hash: HASH, results: [resultOf(a, null)] }, [a]), One(paidNow(a)), '"Settled"', 'Nothing was left to settle here'],
  ['done, all', at({ at: 'done', hash: HASH, results: [resultOf(a), resultOf(b, null), resultOf(c)] }, [a, b, c]), All([a, b, c, open].map(paidNow)), '"Settled"', 'Logo, second halfNothing was left to settle here'],
  ['unclear', at({ at: 'unclear', text: 'The wallet has not answered.', hash: null }, [a]), One(a), 'Settle to the payee', 'The wallet has not answered.'],
  ['unclear with a hash', real(at({ at: 'unclear', text: 'It is sent.', hash: HASH }, [a])), One(a), 'Settle to the payee', '0x5e5e…5e5e'],
  ['unclear, all', at({ at: 'unclear', text: 'The wallet has not answered.', hash: null }, [a, b, c]), All(), 'Settle 3 requests', 'The wallet has not answered.'],
];

describe('every row of the table', () => {
  test.each(ROWS)('%s', (_, s, what, action, says) => {
    expect(row(settlePlace(s, what))).toBe(action);
    expect(words(s, what)).toContain(says);
  });
});

describe('which place a settle belongs to', () => {
  const RUNS: SettleView[] = [{ at: 'preparing' }, { at: 'wallet', askedAt: 0 }, { at: 'confirming', hash: HASH }];
  test.each(RUNS)('another request is not busy while $at', (view) => {
    for (const what of [One(b), All()]) {
      const p = settlePlace(at(view, [a]), what);
      expect(p && 'off' in p.action && [p.action.busy, p.action.off]).toEqual([null, 'Another request is being settled']);
      expect(p?.says?.at).toBe('cost');
    }
  });
  test('all of them run: each of them is busy, and one that was not asked for is off', () => {
    const s = at({ at: 'wallet', askedAt: 0 }, [a, b]);
    expect(row(settlePlace(s, One(a)))).toContain('busy');
    expect(row(settlePlace(s, One(c)))).toBe('Settle to the payee, off: Another request is being settled');
    // What the wallet shows is the transaction, also on the sheet of one of them.
    expect(words(s, One(a))).toContain('Multicall3');
  });
  test('an end of another request is not told here', () => {
    for (const view of [{ at: 'idle', notice: NOTICE }, { at: 'unclear', text: 'Not here.', hash: null }, { at: 'done', hash: HASH, results: [resultOf(a)] }] as SettleView[]) {
      const p = settlePlace(at(view, [a]), One(b));
      expect([row(p), p?.notice, p?.says?.at]).toEqual(['Settle to the payee', null, 'cost']);
    }
  });
  test('a notice for one is not told over the list, and one for all not on a sheet', () => {
    expect(settlePlace(at({ at: 'idle', notice: NOTICE }, [a]), All())?.notice).toBeNull();
    expect(settlePlace(at({ at: 'idle', notice: NOTICE }, [a, b, c]), One(a))?.notice).toBeNull();
  });
});

describe('what waits', () => {
  test('no money, no place', () => {
    expect(settlePlace(at(IDLE), One(open))).toBeNull();
    expect(settlePlace(at(IDLE), One({ ...a, state: null }))).toBeNull();
    expect(settlePlace(null, One(a))).toBeNull();
    expect(settlesHere({ at: at(IDLE), ...One(open) })).toBe(false);
    expect(settlesHere({ at: at(IDLE), ...One(a) })).toBe(true);
    expect(htmlOf(<Settle at={null} {...One(a)} />).html).toBe('');
  });
  test('money waits whatever the state is called', () => {
    const state = a.state as NonNullable<Entry['state']>;
    for (const status of ['part', 'arrived', 'overpaid'] as const) expect(row(settlePlace(at(IDLE), One({ ...a, state: { ...state, status } })))).toBe('Settle to the payee');
  });
  test('the button for all needs two, and takes only those with money', () => {
    expect(settlePlace(at(IDLE), All([a, open]))).toBeNull();
    expect(settlePlace(at(IDLE), All([a, open, b]))?.press.map((e) => e.invoiceId)).toEqual([a.invoiceId, b.invoiceId]);
  });
  test('more than one transaction takes: the oldest, and it says so', () => {
    const many = Array.from({ length: LIMITS.settleBatchMax + 2 }, (_, i): Entry => ({ ...a, invoiceId: `0x${i.toString(16).padStart(64, '0')}`, createdAt: 1000 - i }));
    const p = settlePlace(at(IDLE), All(many));
    expect(row(p)).toBe(`Settle ${LIMITS.settleBatchMax} requests`);
    expect(p?.press[0]?.invoiceId).toBe(many.at(-1)?.invoiceId);
    expect(p?.press).not.toContain(many[0]);
    expect(words(at(IDLE), All(many))).toContain(`the oldest of the ${many.length} that wait`);
  });
});

describe('after the end', () => {
  const DONE: SettleView = { at: 'done', hash: HASH, results: [resultOf(a)] };
  test('a state from before this settle does not offer the same money again', () => expect(row(settlePlace(at(DONE, [a]), One(a)))).toBe('"Settled"'));
  test('money that came after it can be settled', () => {
    const more = paidNow(a);
    expect(row(settlePlace(at(DONE, [a]), One({ ...more, state: more.state && { ...more.state, pending: 1n } })))).toBe('Settle to the payee');
  });
  test('a notice that nothing waits, once the state says so too', () => {
    const p = settlePlace(at({ at: 'idle', notice: { code: 'ALREADY_SETTLED', text: '' } as Note }, [a]), One(paidNow(a)));
    expect([row(p), p?.says]).toEqual(['"Nothing is left to settle"', null]);
  });
  test('the wallets cannot be changed while one is asked', () => {
    const several = { wallets: WALLETS, picked: 'second' };
    expect(settlePlace(at(IDLE, [], several), One(a))?.choice).toEqual({ locked: false });
    expect(settlePlace(at({ at: 'wallet', askedAt: 0 }, [a], several), One(a))?.choice).toEqual({ locked: true });
  });
});

describe('what a person can open', () => {
  test('the transaction is a link to BscScan, and in a simulated world a text', () => {
    const s = at({ at: 'confirming', hash: HASH }, [a]);
    expect(htmlOf(<Settle at={s} {...One(a)} />).all('href')).toEqual([]);
    expect(htmlOf(<Settle at={real(s)} {...One(a)} />).all('href')).toEqual([bnbTx(HASH)]);
  });
  test('the address that the wallet shows, whole', () => {
    const text = (about: Entry[], what: SettleWhat): string => words(at({ at: 'wallet', askedAt: 0 }, about), what);
    expect(text([a], One(a))).toContain(DEPLOYMENT.factory);
    expect(text([a, b, c], All())).toContain(MULTICALL3);
  });
  test('many results are folded', () => {
    const many = Array.from({ length: 7 }, (_, i): Entry => ({ ...a, invoiceId: `0x${i.toString(16).padStart(64, '0')}` }));
    const html = (n: number): string => htmlOf(<Settle at={at({ at: 'done', hash: HASH, results: many.slice(0, n).map((e) => resultOf(e)) }, many.slice(0, n))} {...All(many)} />).html;
    expect([html(6), html(7)].map((h) => h.includes('<details'))).toEqual([false, true]);
  });
});

test('the word over each notice of a settle', () => {
  const word = (code: string): string => noticeHead({ code, text: '' } as Note).word;
  expect(['DECLINED', 'NOT_SENT', 'STILL_WAITING', 'TOO_MANY'].map(word)).toEqual(Array(4).fill('Not settled'));
  expect(['NOTHING_WAITING', 'ALREADY_SETTLED'].map(word)).toEqual(['Nothing waits', 'Already settled']);
  expect(['CHAIN_UNREAD', 'STATE_UNREAD'].map(word)).toEqual(Array(2).fill('Could not check'));
});
