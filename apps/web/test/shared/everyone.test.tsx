import type { PaySnapshot, PublicFacts, ReceiptSnapshot } from '@payeeonly/session';
import { describe, expect, test } from 'vitest';
import { SCENES } from '../../src/pay/stages.ts';
import { bandOf } from '../../src/shared/Everyone.tsx';
import { Everyone } from '../../src/shared/index.ts';
import { START, checked, paid, paidElsewhere, unclear } from '../../src/shared/stages.ts';
import { htmlOf } from '../kit/html.ts';

const payment = await paid();
const receipt = (await checked(payment)).at(-1) as ReceiptSnapshot;
const PAYEE = payment.facts.terms.payee;
const REFUND = payment.ready.refund.address as string;
const done = receipt.check;
if (done.at !== 'done') throw new Error('not checked');

/** What each cell shows: its value, else the words that wait there; and its time. */
const shown = (s: Parameters<typeof bandOf>[0]): string[] | undefined => bandOf(s)?.cells.map((c) => [c.value ?? c.address ?? c.when, c.time].filter(Boolean).join(', ').replaceAll('\u00a0', ' '));
const withFacts = (publicFacts: PublicFacts): { receipt: ReceiptSnapshot } => ({ receipt: { ...receipt, check: { ...done, publicFacts } } });

describe('the four cells', () => {
  const NO = { at: 'no' } as const;
  const MAYBE = { at: 'maybe' } as const;
  const UNREAD = 'Public, not read on this page';
  const TIME = '3 Jan 2027, 10:30 UTC';
  const usdt = 48_500000000000000000n;
  const ROWS: Array<[name: string, facts: PublicFacts, cells: string[]]> = [
    ['no', { sent: NO, refund: NO, arrived: NO, settled: NO }, ['once sent', 'once sent', 'once it arrived', 'once settled']],
    ['maybe', { sent: MAYBE, refund: MAYBE, arrived: MAYBE, settled: MAYBE }, Array(4).fill('Maybe public already')],
    ['yes', { sent: { at: 'yes', zat: 6_920_000n, time: START }, refund: { at: 'yes', address: REFUND }, arrived: { at: 'yes', amount: usdt, time: START }, settled: { at: 'yes', payee: PAYEE } }, [`0.0692 ZEC, ${TIME}`, REFUND, `48.50 USDT, ${TIME}`, PAYEE]],
    ['yes, not read', { sent: { at: 'yes', zat: null, time: null }, refund: { at: 'yes', address: null }, arrived: NO, settled: NO }, [UNREAD, UNREAD, 'once it arrived', 'once settled']],
    ['yes, the time not read', { sent: { at: 'yes', zat: 6_920_000n, time: null }, refund: NO, arrived: { at: 'yes', amount: usdt, time: null }, settled: NO }, ['0.0692 ZEC', 'once sent', '48.50 USDT', 'once settled']],
    ['yes, only the amount not read', { sent: { at: 'yes', zat: null, time: START }, refund: NO, arrived: NO, settled: NO }, [`${UNREAD}, ${TIME}`, 'once sent', 'once it arrived', 'once settled']],
  ];
  test.each(ROWS)('%s', (_, facts, cells) => {
    expect(shown(withFacts(facts))).toEqual(cells);
    // The count of the kit takes what has a value.
    const count = Object.values(facts).filter((f) => f.at === 'yes').length;
    expect(htmlOf(<Everyone {...withFacts(facts)} />).words).toContain(`${count} of 4`);
  });
});

describe('a payment', () => {
  const at = (pay: PaySnapshot['pay']): { payment: PaySnapshot } => ({ payment: { ...payment.ready, pay } });
  test('the title goes by what the wallet was asked', async () => {
    const lost = (await unclear()).pay;
    const sent = payment.stages.get('sent')?.pay;
    const notice = { code: 'DECLINED', text: '' } as unknown as Extract<PaySnapshot['pay'], { at: 'idle' }>['notice'];
    const titles = [
      { at: 'idle', notice: null }, { at: 'preparing', doing: 'quote' }, { at: 'ask-price' }, { at: 'ask-maximum' }, payment.wallet.pay, { at: 'other-tab' }, lost, sent, { at: 'idle', notice },
    ].map((pay) => bandOf(at(pay as PaySnapshot['pay']))?.title);
    expect(titles).toEqual([...Array(4).fill('Everyone will see'), ...Array(4).fill('Everyone can see'), 'Everyone will see']);
  });
  test('before the press the refund address stands in its cell', () => {
    expect(shown({ payment: payment.ready })).toEqual(['once sent', `${REFUND.slice(0, 6)}…${REFUND.slice(-4)}, once sent`, 'once it arrived', 'once settled']);
    expect(shown({ payment: { ...payment.ready, refund: { ...payment.ready.refund, address: null } } })?.[1]).toBe('once sent');
  });
  test('nobody has shown the payment yet', () => expect(shown({ payment: payment.stages.get('sent') ?? null })).toEqual(['Maybe public already', 'Maybe public already', 'once it arrived', 'once settled']));
  test('an unclear outcome of which something is seen', async () => expect(shown({ payment: await unclear() })?.slice(0, 2)).toEqual(['Public, not read on this page', 'Public, not read on this page']));
  test('paid from elsewhere, settled and not', async () => {
    const theirs = "In the payer's receipt";
    expect(shown({ payment: await paidElsewhere(true) })).toEqual([theirs, theirs, '48.50 USDT', PAYEE]);
    const waits = await paidElsewhere(false);
    expect(shown({ payment: waits })).toEqual([theirs, theirs, '48.50 USDT', 'once settled']);
    expect(bandOf({ payment: waits })?.title).toBe('Everyone can see');
    // A payment of this browser is not from elsewhere, also when BNB Chain calls the request paid.
    expect(shown({ payment: { ...waits, pay: payment.stages.get('seen')?.pay as PaySnapshot['pay'] } })?.[0]).toContain('ZEC');
  });
  test('from another wallet: it chooses the refund address, and what the payer said makes nothing certain', async () => {
    const open = await SCENES['other-open']();
    expect(bandOf({ payment: open })?.title).toBe('Everyone will see');
    expect(shown({ payment: open })).toEqual(['once sent', 'chosen by that wallet', 'once it arrived', 'once settled']);
    const said = await SCENES['other-said']();
    expect(bandOf({ payment: said })?.title).toBe('Everyone can see');
    expect(shown({ payment: said })?.slice(0, 2)).toEqual(['Maybe public already', 'Maybe public already']);
    expect(shown({ payment: await SCENES['other-arrived']() })).toEqual(['In the receipt', 'In the receipt', '48.50 USDT', 'once settled']);
    expect(shown({ payment: await SCENES['other-settled']() })).toEqual(['In the receipt', 'In the receipt', '48.50 USDT', PAYEE]);
  });
  test('the static HTML has all four cells, a refused link has no band', () => {
    expect(shown({ payment: null })).toEqual(['once sent', 'once sent', 'once it arrived', 'once settled']);
    expect(bandOf({ payment: { ...payment.ready, link: { at: 'refused', code: 'UNREADABLE', text: '' } } })).toBeNull();
  });
});

describe('a receipt', () => {
  test('a shielded refund address is shown short, and it says who chose it', () => {
    const address = `u1${'q'.repeat(139)}`;
    const facts = withFacts({ sent: { at: 'no' }, refund: { at: 'yes', address, shielded: true }, arrived: { at: 'no' }, settled: { at: 'no' } });
    expect(shown(facts)?.[1]).toBe(`${address}, a shielded address that the wallet chose`);
    const { words } = htmlOf(<Everyone {...facts} />);
    expect(words).toContain('u1qqqq…qqqq');
    expect(words).toContain('a shielded address that the wallet chose');
  });
  const being = Array(4).fill('Being checked');
  test.each<[string, ReceiptSnapshot | null, string[]]>([
    ['the static HTML', null, Array(4).fill('Waiting')],
    ['idle', { ...receipt, check: { at: 'idle' } }, being],
    ['running', { ...receipt, check: { at: 'running', asked: done.asked } }, being],
    ['failed', { ...receipt, check: { at: 'failed', text: '' } }, Array(4).fill('Could not check')],
  ])('%s', (_, s, cells) => {
    expect(shown({ receipt: s })).toEqual(cells);
    expect(bandOf({ receipt: s })?.title).toBe('Everyone can see');
  });
  test('a refused link has no band', () => expect(htmlOf(<Everyone receipt={{ ...receipt, link: { at: 'refused', code: 'UNREADABLE', text: '' } }} />).html).toBe(''));
  test('an address is short, and whole on request', () => {
    const { html, words } = htmlOf(<Everyone receipt={receipt} />);
    expect(words).toContain(`${PAYEE.slice(0, 6)}…${PAYEE.slice(-4)}`);
    expect(html).toContain('Show the whole address');
  });
});
