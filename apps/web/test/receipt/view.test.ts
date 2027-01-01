// Every row of docs/WEB.md section 3, "/r", and what wins where several are true.
import { LIMITS, type InvoiceState, type ReceiptSnapshot } from '@payeeonly/session';
import { describe, expect, test } from 'vitest';
import { RECEIPTS } from '../../src/receipt/states.tsx';
import { receiptView, settlesOf, type Settles } from '../../src/receipt/view.ts';

type Name = keyof typeof RECEIPTS;
const NAMES = Object.keys(RECEIPTS) as Name[];
const seen = Object.fromEntries(await Promise.all(NAMES.map(async (n) => [n, await RECEIPTS[n]()]))) as Record<Name, ReceiptSnapshot[]>;
const last = (n: Name): ReceiptSnapshot => seen[n].at(-1) as ReceiptSnapshot;
const looking = (n: Name): ReceiptSnapshot => seen[n].findLast((s) => s.nextCheckAt !== null) as ReceiptSnapshot;
const view = (s: ReceiptSnapshot | null, settles: Settles = 'no', now: number | null = null) => receiptView(s, { now, settles });
const failed: ReceiptSnapshot = { ...last('paid'), check: { at: 'failed', text: 'The check stopped.' } };

describe('while it is checked', () => {
  const running = seen.paid.filter((s) => s.check.at === 'running' || s.check.at === 'idle');
  test('before the page runs it waits, and says nothing of a check', () => expect(view(null)).toEqual({ head: { mark: 'waiting', word: 'Waiting' }, verdict: null, chain: null, next: null, action: null }));
  test('nothing is said about the payment until the result', () => {
    expect(running.length).toBeGreaterThan(2);
    for (const s of running) expect(view(s)).toMatchObject({ head: { mark: 'now', word: 'Checking' }, verdict: { mark: 'now', headline: 'Being checked', reasons: [] }, next: null, action: null });
  });
  test('the state on BNB Chain stands there as soon as it is read', () => {
    expect(view({ ...(running[0] as ReceiptSnapshot), invoice: null }).chain).toBeNull();
    expect(view({ ...(running[0] as ReceiptSnapshot), invoice: last('paid').invoice }).chain).toMatchObject({ word: 'Paid' });
  });
});

describe('the verdict', () => {
  test.each<[Name, mark: string, headline: string]>([
    ['paid', 'done', 'Paid on time from shielded funds'],
    ['oneSource', 'done', 'Paid on time, one Zcash source'],
    ['late', 'done', 'Paid after the expiry'],
    ['transparent', 'done', 'Paid from transparent funds'],
    ['overpaid', 'done', 'Paid on time from shielded funds'],
    ['part', 'partway', 'Partially paid'],
    ['waits', 'partway', 'Arrived, not settled'],
    ['refunded', 'refused', 'Refunded'],
    ['noRecord', 'unknown', 'Not verifiable'],
    ['noSource', 'unknown', 'Not verifiable'],
    ['routeDown', 'unknown', 'Not verifiable'],
    ['oneNode', 'done', 'Paid on time from shielded funds'],
    ['nodesDiffer', 'unknown', 'Not verifiable'],
  ])('%s', (n, mark, headline) => {
    const { verdict, head } = view(last(n));
    expect(verdict).toMatchObject({ mark, headline: expect.stringContaining(headline) as string });
    // A tick beside the time of the check would read as a yes.
    expect(head).toEqual({ mark: null, word: expect.stringMatching(/^Checked \d/) as string });
  });
  test.each<[Name, string | null]>([
    ['paid', null],
    ['oneSource', '5 of 6 checks pass. Only one source confirms that shielded funds paid this.'],
    ['transparent', "4 of 6 checks pass. The payer's address is visible."],
    ['late', '5 of 6 checks pass.'],
    ['waits', null],
    ['refunded', null],
    ['noRecord', null],
  ])('%s: a tick over a check that did not pass says how many did', (n, tally) => expect(view(last(n)).verdict?.tally).toBe(tally));
  test.each(NAMES.filter((n) => !['waits', 'oneSource', 'transparent'].includes(n)))('%s: the headline, the reason and what is true besides are the words of the session', (n) => {
    const { check } = last(n);
    if (check.at !== 'done') throw new Error('not done');
    const { headline, why, also } = check.words;
    expect(view(last(n)).verdict).toMatchObject({ headline, reasons: [...(why ? [why.text] : []), ...also.map((a) => a.text)] });
  });
  test.each(['oneSource', 'transparent'] as const)('%s: what the headline is short of stands beside the tally, and the check says why', (n) => {
    const { check } = last(n);
    if (check.at !== 'done') throw new Error('not done');
    const { headline, why, also } = check.words;
    expect(view(last(n)).verdict).toMatchObject({ headline, reasons: also.map((a) => a.text) });
    expect(check.words.checks.find((c) => c.id === why?.check)?.found).toBe(why?.text);
  });
  test('all of the money waits: the verdict says it, and the state beside it does not say it again', () => {
    const s = last('waits');
    if (s.check.at !== 'done' || !s.invoice) throw new Error('not done');
    const why = s.check.words.why?.text;
    const waits = '48.50\u00a0USDT waits at the address of this request.';
    expect(view(s, 'offered')).toMatchObject({ verdict: { headline: 'Arrived, not settled', reasons: [waits] }, chain: 'said', action: 'settle' });
    // What the verdict does not say stands there: an earlier payment, or that the state could not be read.
    const more = view({ ...s, invoice: { ...s.invoice, status: 'paid', totalPaid: s.invoice.pending } });
    expect(more).toMatchObject({ verdict: { reasons: [why] }, chain: { word: 'Paid' } });
    expect(view({ ...s, invoice: null })).toMatchObject({ verdict: { reasons: [why] }, chain: { word: 'Could not check' } });
  });
  test('not verifiable, because a check failed: refused', () => {
    const s = last('noRecord');
    if (s.check.at !== 'done' || !s.check.words.why) throw new Error('not done');
    const { words } = s.check;
    const checks = words.checks.map((c) => (c.id === words.why?.check ? { ...c, status: 'fail' as const } : c));
    expect(view({ ...s, check: { ...s.check, words: { ...words, checks } } }).verdict?.mark).toBe('refused');
  });
  test('in progress: the ring turns while the page looks again, and stands still when it has stopped', () => {
    expect(view(looking('inProgress')).verdict?.mark).toBe('now');
    expect(view(last('inProgress')).verdict?.mark).toBe('partway');
  });
});

describe('what a receipt says about the nodes of BNB Chain', () => {
  test('one node alone: the verdict stands, and the reader is told', () => expect(view(last('oneNode')).verdict?.reasons.join(' ')).toContain('One node alone stands behind the facts about BNB Chain.'));
  test('two that contradict each other: nothing is concluded', () => expect(view(last('nodesDiffer')).verdict?.reasons.join(' ')).toContain('The BNB Chain nodes contradict each other'));
  test('a block that is not final yet: the page looks again within seconds', () => {
    const s = looking('notFinal');
    if (s.check.at !== 'done') throw new Error('not done');
    expect(s.check.result.notFinal).toBe(true);
    expect((s.nextCheckAt as number) - s.check.finishedAt).toBeLessThanOrEqual(LIMITS.receiptRepeatFinalMs);
    expect(view(s).verdict).toMatchObject({ mark: 'now', reasons: [expect.stringContaining('in a block that is not final yet. That takes a few seconds.')] });
  });
});

describe('when the page looks again', () => {
  const s = looking('inProgress');
  const at = s.nextCheckAt as number;
  test.each<[string, number | null, string]>([
    ['without a clock', null, 'The page looks again by itself.'],
    ['28 seconds before', at - 28_000, 'The page looks again by itself in 28 seconds.'],
    ['the last moment', at - 1, 'The page looks again by itself in 1 second.'],
    ['its time has come', at, 'Looking now'],
  ])('%s', (_, now, text) => expect(view(s, 'no', now).next).toBe(text));
  test('it has stopped: said where the verdict could still change, and only there', () => {
    expect(view(last('inProgress')).next).toMatch(/^This page has stopped looking/);
    expect(view(last('waits')).next).toMatch(/^This page has stopped looking/);
    for (const n of ['paid', 'late', 'refunded', 'noRecord'] as const) expect(view(last(n)).next).toBeNull();
  });
});

describe('the request on BNB Chain', () => {
  const invoice = (status: InvoiceState['status'], totalPaid: bigint, pending: bigint): InvoiceState => ({ ...(last('paid').invoice as InvoiceState), status, totalPaid: totalPaid * 10n ** 18n, pending: pending * 10n ** 18n });
  test.each<[InvoiceState, mark: string, word: string, text: string]>([
    [invoice('open', 0n, 0n), 'waiting', 'Open', 'Nothing has arrived.'],
    [invoice('part', 0n, 20n), 'partway', 'Part of it came', '20.00 USDT waits to be settled.'],
    [invoice('part', 20n, 5n), 'partway', 'Part of it came', '20.00 USDT moved to the payee. 5.00 USDT waits to be settled.'],
    [invoice('arrived', 0n, 48n), 'partway', 'Arrived', '48.00 USDT waits to be settled.'],
    [invoice('paid', 48n, 0n), 'done', 'Paid', '48.00 USDT moved to the payee.'],
    [invoice('overpaid', 60n, 0n), 'done', 'Overpaid', '60.00 USDT moved to the payee.'],
  ])('%# is the state', (state, mark, word, text) => expect(view({ ...last('paid'), invoice: state }).chain).toEqual({ mark, word, text: text.replace(/(\d) USDT/g, '$1\u00a0USDT'), limit: null }));
  test('it stands there without a record of the route, called what it is', () => {
    expect(view(last('noRecord')).chain).toMatchObject({ mark: 'done', word: 'Paid', limit: 'This is about the request. It does not confirm this payment.' });
    expect(view(failed).chain).toMatchObject({ limit: expect.any(String) });
    expect(view({ ...last('noRecord'), invoice: invoice('open', 0n, 0n) }).chain).toMatchObject({ limit: null });
  });
  test('no answer is neither good nor bad news', () => {
    for (const s of [last('paid'), failed]) expect(view({ ...s, invoice: null }).chain).toMatchObject({ mark: 'unknown', word: 'Could not check' });
  });
});

describe('the place of the main action', () => {
  test('settling, when money waits', () => {
    expect(view(last('waits'), 'offered').action).toBe('settle');
    expect(view(last('paid'), 'no').action).toBeNull();
  });
  test('a check that failed is repeated, also where money waits', () => {
    expect(view(failed, 'no')).toMatchObject({ head: { mark: 'unknown', word: 'Not checked' }, verdict: { mark: 'unknown', headline: 'Could not check', reasons: ['The check stopped.'] }, action: 'check' });
    expect(view(failed, 'offered').action).toBe('check');
  });
  test('but not while the wallet is asked', () => expect(view(failed, 'at-work').action).toBe('settle'));
  test('what a press is at', () => {
    const at = (word: string) => ({ snapshot: { settle: { at: word } } }) as unknown as Parameters<typeof settlesOf>[0];
    expect(settlesOf(null, true)).toBe('no');
    expect(settlesOf(at('wallet'), false)).toBe('no');
    expect(['idle', 'preparing', 'wallet', 'confirming', 'done', 'unclear'].map((w) => settlesOf(at(w), true))).toEqual(['offered', 'at-work', 'at-work', 'at-work', 'offered', 'offered']);
  });
});
