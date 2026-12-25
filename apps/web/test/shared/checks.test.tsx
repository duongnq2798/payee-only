import { CHECK_TITLES, type Ports, type ReceiptSnapshot } from '@payeeonly/session';
import { describe, expect, test } from 'vitest';
import { CHECK_GATES } from '../../src/path/index.ts';
import { SixChecks } from '../../src/shared/index.ts';
import { checksOf, took } from '../../src/shared/SixChecks.tsx';
import { START, checked, paid } from '../../src/shared/stages.ts';
import { htmlOf } from '../kit/html.ts';

const payment = await paid();
const seen = await checked(payment);
const last = seen.at(-1) as ReceiptSnapshot;
const doneOf = (s: ReceiptSnapshot) => {
  if (s.check.at !== 'done') throw new Error('not done');
  return s.check;
};
const words = (rows: ReturnType<typeof checksOf>): string[] => rows.map((c) => `${c.mark} ${c.word}`);
/** The rows stand in the order of the gates in the picture, not in that of the session. */
const TITLES = CHECK_GATES.map((id) => CHECK_TITLES[id]);

describe('while they run', () => {
  const asked = (rows: Array<[at: 'asked' | 'answered' | 'failed', checks: string[]]>): ReceiptSnapshot =>
    ({ ...last, check: { at: 'running', asked: rows.map(([at, checks], i) => ({ source: `source ${i}`, at, ms: at === 'asked' ? null : 800, checks })) } }) as ReceiptSnapshot;

  test.each([null, seen[0] as ReceiptSnapshot, asked([])])('six titles from the start', (s) => {
    expect(checksOf(s).map((c) => c.what)).toEqual(TITLES);
    expect(new Set(words(checksOf(s)))).toEqual(new Set(['waiting Waiting']));
  });
  test('which question is open, and how long an answer took', () => {
    const rows = checksOf(asked([['asked', ['bnb-transfer', 'settlement']], ['answered', ['route']], ['failed', ['zcash-a']]]));
    expect(words(rows)).toEqual(['waiting Waiting', 'unknown No answer', 'waiting Waiting', 'waiting Answered', 'now Checking', 'now Checking']);
    expect(rows.map((c) => c.sources.map((x) => [x.text, x.took?.trim() || undefined]).flat())).toEqual([['This device', undefined], ['Source 2', '0.8\u00a0s'], [], ['Source 1', '0.8\u00a0s'], ['Source 0', undefined], ['Source 0', undefined]]);
  });
  test('no answer is called a result', () => {
    for (const s of seen.slice(0, -1)) expect(words(checksOf(s)).join()).not.toMatch(/Pass|Failed|Could not/);
  });
  test('what is not there yet is not read out as if it were', () => expect(htmlOf(<SixChecks receipt={null} />).heard).not.toContain('retina'));
});

describe('every verdict', () => {
  const zcash = (change: (tx: { transparentInputs: number; blockTime: number | null }) => object): Partial<Ports> => ({
    zcash: payment.at.ports.zcash.map((z) => ({
      ...z,
      getTx: async (id: string) => {
        const tx = await z.getTx(id);
        return tx && { ...tx, ...change(tx) };
      },
    })) as Ports['zcash'],
  });
  const DAYS = 4 * 24 * 3600;
  const late = (): Partial<Ports> => {
    const { bnb } = payment.at.ports;
    const getBlock = async (a: never): Promise<unknown> => {
      const block = (await (bnb.getBlock as (x: never) => Promise<{ timestamp: bigint }>)(a)) as { timestamp: bigint };
      return { ...block, timestamp: block.timestamp + BigInt(DAYS) };
    };
    return { ...zcash((tx) => ({ blockTime: (tx.blockTime ?? 0) + DAYS })), bnb: { ...bnb, getBlock } as unknown as Ports['bnb'] };
  };
  const at = async (fault: Parameters<typeof payment.at.control.set>[0]): Promise<ReceiptSnapshot[]> => {
    payment.at.control.set(fault);
    try {
      return await checked(payment);
    } finally {
      payment.at.control.clear(fault);
    }
  };
  const part = async (): Promise<ReceiptSnapshot[]> => {
    const p = await paid({ settle: false });
    const { bnb } = p.at.ports;
    // The delivery brings less than was asked for.
    const getTransactionReceipt = async (a: never): Promise<unknown> => {
      const r = (await (bnb.getTransactionReceipt as (x: never) => Promise<{ logs: Array<{ data: string }> }>)(a)) as { logs: Array<{ data: string }> };
      return { ...r, logs: r.logs.map((l) => ({ ...l, data: `0x${(20n * 10n ** 18n).toString(16).padStart(64, '0')}` })) };
    };
    return checked(p, { bnb: { ...bnb, getTransactionReceipt } as unknown as Ports['bnb'] });
  };
  const VERDICTS: Array<[code: string, get: () => Promise<ReceiptSnapshot[]>, statuses: string]> = [
    ['PAID_ON_TIME_SHIELDED', async () => seen, 'pass pass pass pass pass pass'],
    ['PAID_ON_TIME_SHIELDED_ONE_SOURCE', () => at('zcash-second-down'), 'pass pass pass unavailable pass pass'],
    ['PAID_LATE', () => checked(payment, late()), 'pass pass pass pass fail pass'],
    ['PAID_FROM_TRANSPARENT', () => checked(payment, zcash(() => ({ transparentInputs: 2 }))), 'pass pass fail fail pass pass'],
    ['AWAITING_SETTLEMENT', async () => checked(await paid({ settle: false })), 'pass pass pass pass pass pending'],
    ['PARTIALLY_PAID', part, 'pass pass pass pass fail pending'],
    ['IN_PROGRESS', async () => checked(await paid({ fault: 'route-short' })), 'pass pending pending pending pending pending'],
    ['REFUNDED', async () => checked(await paid({ fault: 'route-refund' })), 'pass fail pass pass pending pending'],
    ['NOT_VERIFIABLE', () => at('zcash-down'), 'pass pass unavailable unavailable unavailable pass'],
  ];
  const WORD = { pass: 'done Pass', fail: 'refused Failed', pending: 'waiting Waiting', unavailable: 'unknown Could not check' };

  test.each(VERDICTS)('%s', async (code, get, statuses) => {
    const s = (await get()).at(-1) as ReceiptSnapshot;
    const check = doneOf(s);
    expect(check.result.verdict.code).toBe(code);
    expect(check.words.checks.map((c) => c.status).join(' ')).toBe(statuses);
    expect(words(checksOf(s))).toEqual(CHECK_GATES.map((id) => WORD[check.words.checks.find((c) => c.id === id)?.status ?? 'pending']));
    const page = htmlOf(<SixChecks receipt={s} />).words;
    // Every sentence of the session as it is, and the library's own words under them.
    for (const c of check.words.checks) for (const text of [c.title, c.exact.expected, c.exact.actual]) expect(page).toContain(text);
    expect(page).toContain(check.result.trust.statement);
  });
});

test('an address in a sentence can be seen whole, and the sentence stays as it is', () => {
  const { words: text, html } = htmlOf(<SixChecks receipt={last} />);
  if (last.link.at !== 'ok') throw new Error('no link');
  expect(text).toContain('They give the address ');
  expect(html).toContain('Address of this request: ');
  expect(html).toContain('The payee&#x27;s wallet: ');
  expect(text.replaceAll(/\s+/g, '')).toContain(last.link.invoiceAddress);
});

test('a check that stopped says so in each row, and no sentence about sources', () => {
  const s: ReceiptSnapshot = { ...last, check: { at: 'failed', text: '' } };
  expect(new Set(words(checksOf(s)))).toEqual(new Set(['unknown Could not check']));
  expect(htmlOf(<SixChecks receipt={s} />).words).not.toContain('exact words');
});

test('how long an answer took', () => expect([took(0), took(99), took(100), took(840), took(10_000)]).toEqual(['under 0.1\u00a0s', 'under 0.1\u00a0s', '0.1\u00a0s', '0.8\u00a0s', '10.0\u00a0s']));
test('the first snapshot is from the time of the world', () => expect(doneOf(last).finishedAt).toBeGreaterThan(START));
