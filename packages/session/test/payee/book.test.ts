import { encodeReceiptLink, invoiceFactoryAbi, toContractTerms } from '@zecpay/core';
import { encodeFunctionData } from 'viem';
import { describe, expect, it } from 'vitest';
import { SIMULATION_PREFIX } from '../../src/config.js';
import { factsOf } from '../../src/links.js';
import { createBook } from '../../src/payee/book.js';
import { bookCsv } from '../../src/payee/csv.js';
import { LINK_REFUSED } from '../../src/texts.js';
import type { BookSnapshot } from '../../src/types.js';
import { settled, testClock } from '../clock.js';
import { DEPLOYMENT, EXPIRY, ORIGIN, PAYEE, fakeChain, fakePage, fakeStore, hashOf, syntheticAddress, terms, usdt } from './world.js';

const KEY = 'payeeonly.v1.book';
const facts = (n: number, over: Parameters<typeof terms>[0] = {}) => factsOf(terms({ salt: hashOf(n), ...over }), DEPLOYMENT, ORIGIN);

function setup(o: { simulated?: boolean; now?: number } = {}) {
  const chain = fakeChain();
  const clock = testClock(o.now);
  const s = fakeStore();
  const p = fakePage();
  const ports = { simulated: o.simulated ?? false, bnb: chain.bnb, clock, page: p.page, store: s.store };
  const open = () => createBook({ deployment: DEPLOYMENT, ports });
  for (let n = 1; n < 5; n++) chain.learn(terms({ salt: hashOf(n) }));
  return { chain, clock, s, p, open };
}

describe('the stored list', () => {
  it('keeps a request, once, and shows it in the next session', () => {
    const w = setup();
    const book = w.open();
    expect(book.add(facts(1))).toBe(true);
    expect(book.add(facts(1))).toBe(true);
    expect(book.add(facts(2))).toBe(true);
    expect(w.open().getSnapshot().entries.map((e) => e.invoiceId)).toEqual([facts(1).invoiceId, facts(2).invoiceId]);
    expect(book.getSnapshot().entries[0]).toEqual({ ...facts(1), createdAt: w.clock.now(), state: null, error: null });
  });
  it('T3: simulated data has its own key', () => {
    const w = setup({ simulated: true });
    w.open().add(facts(1));
    expect([...w.s.data.keys()]).toEqual(['payeeonly.sim.v1.book']);
  });
  it('removes a request and keeps the others', () => {
    const w = setup();
    const book = w.open();
    book.add(facts(1));
    book.add(facts(2));
    expect(book.remove(facts(1).invoiceId)).toBe(true);
    expect(w.open().getSnapshot().entries.map((e) => e.invoiceId)).toEqual([facts(2).invoiceId]);
  });
  it('takes in a request from its link: one made in another browser, or before the data of this one was cleared', () => {
    const w = setup();
    const book = w.open();
    expect(book.addLink(` ${facts(1).payLink}\n`)).toBeNull();
    expect(book.addLink(facts(1).payLink)).toBeNull();
    expect(book.getSnapshot().entries).toEqual([{ ...facts(1), createdAt: w.clock.now(), state: null, error: null }]);
  });
  it('says why a link is not taken in, and changes nothing', () => {
    const w = setup();
    const book = w.open();
    const receipt = encodeReceiptLink(ORIGIN, { terms: facts(1).terms, depositAddress: syntheticAddress('book: deposit'), zcashTxid: 'a'.repeat(64) }, DEPLOYMENT);
    expect(book.addLink('')).toEqual({ code: 'BAD_LINK', text: LINK_REFUSED.BAD_LINK });
    expect(book.addLink(receipt)).toEqual({ code: 'BAD_LINK', text: LINK_REFUSED.BAD_LINK });
    expect(book.addLink(facts(1).payLink.slice(0, -4))?.text).toMatch(/^This link is not (complete|written)/);
    expect(w.s.data.size).toBe(0);
    w.s.fault.lost = true;
    expect(book.addLink(facts(1).payLink)).toEqual({ code: 'NOT_ADDED', text: expect.stringContaining('was not added') });
  });
  it('T5: a request of the simulation comes into no real list', () => {
    const made = facts(1, { reference: `${SIMULATION_PREFIX}Server rent` }).payLink;
    expect(setup().open().addLink(made)).toEqual({ code: 'SIMULATED_REQUEST', text: expect.stringContaining('made in a simulation') });
    expect(setup({ simulated: true }).open().addLink(made)).toBeNull();
  });
  it('says false when the browser does not store it', () => {
    for (const fault of ['set', 'lost', 'get'] as const) {
      const w = setup();
      w.s.fault[fault] = true;
      const book = w.open();
      expect(book.add(facts(1))).toBe(false);
      expect(book.getSnapshot().entries).toEqual([]);
    }
  });
  it('M11: data that cannot be read is shown raw and never overwritten', () => {
    for (const raw of ['{', '{}', 'null', '[1]', '[{"payLink":1,"createdAt":1}]', '[{"payLink":"x","createdAt":"1"}]', '[{"payLink":"x","createdAt":1e99}]']) {
      const w = setup();
      w.s.data.set(KEY, raw);
      const book = w.open();
      expect(book.getSnapshot().unreadable?.raw).toBe(raw);
      expect(book.add(facts(1))).toBe(false);
      expect(book.remove(facts(1).invoiceId)).toBe(false);
      expect(w.s.data.get(KEY)).toBe(raw);
      expect(w.s.writes()).toBe(0);
    }
  });
  it('an entry of another or of no named deployment, or whose link does not decode, is kept and left out, and the error counts them', () => {
    const w = setup();
    const foreign = [
      { payLink: facts(3).payLink, createdAt: 5, factory: '0x1111111111111111111111111111111111111111' },
      { payLink: `${ORIGIN}/pay#v1.broken`, createdAt: 6, factory: DEPLOYMENT.factory },
      { payLink: facts(4).payLink, createdAt: 7 },
    ];
    w.s.data.set(KEY, JSON.stringify(foreign));
    const book = w.open();
    book.add(facts(1));
    book.add(facts(2));
    book.remove(facts(2).invoiceId);
    expect(book.getSnapshot().entries.map((e) => e.invoiceId)).toEqual([facts(1).invoiceId]);
    expect(book.getSnapshot().error).toMatch(/^3 stored requests/);
    expect((JSON.parse(w.s.data.get(KEY) as string) as unknown[]).slice(0, 3)).toEqual(foreign);
  });
  it('adds to what another tab stored in the meantime, and follows its changes', async () => {
    const w = setup();
    const [a, b] = [w.open(), w.open()];
    a.start();
    a.add(facts(1));
    b.add(facts(2));
    a.add(facts(3));
    expect(a.getSnapshot().entries).toHaveLength(3);
    w.s.external(KEY, JSON.stringify([{ payLink: facts(4).payLink, createdAt: 5, factory: DEPLOYMENT.factory }]));
    await settled();
    expect(a.getSnapshot().entries.map((e) => [e.invoiceId, e.state?.status])).toEqual([[facts(4).invoiceId, 'open']]);
    a.stop();
  });
});

describe('the state of the requests', () => {
  it('reads all of them in one call after the start, and a new one as soon as it is added', async () => {
    const w = setup();
    w.chain.deliver(terms({ salt: hashOf(1) }), usdt('10'));
    const book = w.open();
    book.add(facts(1));
    book.add(facts(2));
    book.start();
    book.start();
    expect(book.getSnapshot().reading).toBe(true);
    book.add(facts(3));
    await settled();
    expect(book.getSnapshot()).toMatchObject({ reading: false, readAt: w.clock.now() });
    expect(book.getSnapshot().entries.map((e) => e.state?.status)).toEqual(['part', 'open', 'open']);
    expect(w.chain.multicalls).toEqual([2, 3]);
    book.stop();
  });
  it('a failed read keeps the last state and names the error', async () => {
    const w = setup();
    const book = w.open();
    book.add(facts(1));
    await book.refresh();
    w.chain.fault.down = 'rpc down';
    await book.refresh();
    expect(book.getSnapshot().entries[0]).toMatchObject({ state: { status: 'open' }, error: expect.stringContaining('rpc down') });
    w.chain.fault.down = undefined;
    await book.refresh();
    expect(book.getSnapshot().entries[0]?.error).toBeNull();
  });
  it('refreshes every 20 seconds while visible, and at once when an older page becomes visible', async () => {
    const w = setup();
    const book = w.open();
    book.add(facts(1));
    book.start();
    await w.clock.advance(60_000);
    expect(w.chain.multicalls).toHaveLength(4);
    w.p.show(false);
    await w.clock.advance(60_000);
    expect(w.chain.multicalls).toHaveLength(4);
    w.p.show(true);
    await settled();
    expect(w.chain.multicalls).toHaveLength(5);
    w.p.show(true);
    await settled();
    expect(w.chain.multicalls).toHaveLength(5);
    book.stop();
  });
  it('stops refreshing when every request is settled', async () => {
    const w = setup();
    const paid = terms({ salt: hashOf(1) });
    w.chain.deliver(paid);
    const book = w.open();
    book.add(facts(1));
    book.start();
    await w.clock.advance(20_000);
    expect(w.chain.multicalls).toHaveLength(2);
    w.chain.execute({ to: DEPLOYMENT.factory, data: encodeFunctionData({ abi: invoiceFactoryAbi, functionName: 'settle', args: [toContractTerms(paid)] }) });
    await w.clock.advance(20_000);
    expect(book.getSnapshot().entries[0]?.state?.status).toBe('paid');
    await w.clock.advance(60_000);
    expect(w.chain.multicalls).toHaveLength(3);
    book.stop();
  });
  it('stops refreshing one day after the expiry', async () => {
    const w = setup({ now: EXPIRY * 1000 + 24 * 3_600_000 - 30_000 });
    const book = w.open();
    book.add(facts(1));
    book.start();
    await w.clock.advance(120_000);
    expect(w.chain.multicalls).toHaveLength(2);
    book.stop();
  });
  it('stop() ends timers, listeners and reads', async () => {
    const w = setup();
    const book = w.open();
    book.add(facts(1));
    book.start();
    book.stop();
    await settled();
    expect(book.getSnapshot()).toMatchObject({ reading: false, readAt: null, entries: [{ state: null }] });
    expect([w.clock.timers(), w.s.listeners.size, w.p.listeners.size]).toEqual([0, 0, 0]);
    book.start();
    await settled();
    expect(book.getSnapshot().entries[0]?.state?.status).toBe('open');
    book.stop();
  });
});

describe('csv', () => {
  const entry = (over: Partial<BookSnapshot['entries'][number]> = {}, reference = 'Invoice 7'): BookSnapshot['entries'][number] => ({
    ...facts(1, { reference }), createdAt: Date.UTC(2027, 0, 5, 9, 0, 0, 250), state: null, error: null, ...over,
  });
  it('has the header, times in UTC, exact amounts and CRLF line ends', () => {
    const f = facts(1);
    const state = { invoiceId: f.invoiceId, amount: usdt('25'), totalPaid: usdt('20.000001'), pending: 0n, status: 'part' as const, covered: false, readAt: Date.UTC(2027, 0, 5, 10) };
    const lines = bookCsv([entry({ state })]).split('\r\n');
    expect(lines[0]).toBe('in this list since,reference,amount,token,payee,expires,state,settled amount,waiting amount,read at,read problem,request id,request address,pay link');
    expect(lines[1]).toBe(`2027-01-05T09:00:00.250Z,Invoice 7,25,USDT,${PAYEE},2027-01-06T09:00:00Z,part,20.000001,0,2027-01-05T10:00:00Z,,${f.invoiceId},${f.invoiceAddress},${f.payLink}`);
    expect(lines.slice(2)).toEqual(['']);
  });
  it('an amount that was not read is empty, never zero', () => {
    expect(bookCsv([entry()])).toContain(',unread,,,,,0x');
  });
  it('quotes a comma and a quotation mark', () => {
    expect(bookCsv([entry({}, 'Rent, "May"')])).toContain(',"Rent, ""May""",25,');
  });
  it('puts an apostrophe before a text that a spreadsheet would run', () => {
    for (const c of ['=', '+', '-', '@']) expect(bookCsv([entry({}, `${c}1+1`)])).toContain(`,'${c}1+1,`);
    expect(bookCsv([entry({}, '=HYPERLINK("x","y")')])).toContain(`,"'=HYPERLINK(""x"",""y"")",`);
    for (const c of ['\t', '\r']) {
      const e = entry();
      expect(bookCsv([{ ...e, terms: { ...e.terms, reference: `${c}=1` } }])).toMatch(/,"?'[\t\r]=1"?,/);
    }
  });
  it('is made from the list on the screen', () => {
    const w = setup();
    const book = w.open();
    book.add(facts(1));
    expect(book.csv()).toBe(bookCsv(book.getSnapshot().entries));
  });
});
