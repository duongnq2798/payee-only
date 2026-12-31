// Everything here is SIMULATED: the fake sources and the fake chain of @zecpay/core's own tests, no network.
import { existsSync, readFileSync } from 'node:fs';
import { ROUTE_LISTS_NO_ZCASH_TX, RouteError, TermsError, VERDICT_CODES, encodePayLink, encodeProofLink, encodeReceiptLink, invoiceAddress, payerProofMessage, zcashMessageHash, type BnbNode } from '@zecpay/core';
import { sign } from 'viem/accounts';
import { describe, expect, it } from 'vitest';
import { DEPOSIT, REFUND, TXID } from '../../core/test/helpers.js';
import { DEST, EXPIRY, OTHER, QUOTED, routeRec, sources as oneNode, terms, zinfo, type Over, type RouteOver } from '../../core/test/review/harness.js';
import { DEPLOYMENT } from '../src/deployment.js';
import { CRASHED, EXIT_CODES, SERVICES, run, type Sources } from '../src/run.js';

/** As the command is wired: two nodes of BNB Chain that agree. */
const sources = (over?: Over): Sources => {
  const s = oneNode(over);
  return { ...s, bnb: ['node-a', 'node-b'].map((operator) => ({ operator, read: { ...s.bnb } })) };
};
const LINK = encodeReceiptLink('https://example.test', { terms, depositAddress: DEPOSIT, zcashTxid: TXID }, DEPLOYMENT);

async function cli(args: string[], s: Sources = sources()) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await run(args, s, (t) => out.push(t), (t) => err.push(t));
  return { code, out: out.join('\n'), err: err.join('\n') };
}

/** A finished record that lists no Zcash transaction, and what each source says about the payment with which the amount was reached. */
const unlisted = (deposited: bigint, first: string | Error, second: string | Error = first, route: RouteOver = {}): Over => ({
  route: routeRec({ origin: [], depositedAmount: deposited.toString(), ...route }),
  zcash: [first, second].map((says, i) => ({ name: `source-${'ab'[i]}`, getTx: async () => zinfo(), coveringPaymentTo: async () => { if (says instanceof Error) throw says; return says; } })),
});
/** The Zcash transaction that paid a surplus back, listed by the route beside the delivery. */
const BACK = 'ab'.repeat(32);
const surplus = (known: boolean): Over => ({
  route: routeRec({ dest: [DEST, BACK], depositedAmount: QUOTED.toString(), usedAmount: (QUOTED - 80_000n).toString(), refundedAmount: '72000' }),
  zcash: ['source-a', 'source-b'].map((name) => ({
    name,
    getTx: async (id: string) => (id === TXID ? zinfo() : known ? zinfo({ txid: BACK, height: 3_700_009, transparentInputs: 3, outputs: [{ address: REFUND, valueZat: 75_000n }] }) : null),
  })),
  bnb: { txs: { [`0x${BACK}`]: { missing: true } } },
});

/** Sources that must not be asked. */
const untouched = (asked: string[]): Sources => ({
  ...sources(),
  route: { status: async () => { asked.push('route'); throw new Error('asked'); } },
  zcash: [{ name: 'z', getTx: async () => { asked.push('zcash'); return null; } }],
});

describe('deployment', () => {
  it('is the one of the deployment file', () => {
    const dir = new URL('../../../contracts/deployments/', import.meta.url);
    const pinned = new URL('56.json', dir);
    const file = JSON.parse(readFileSync(existsSync(pinned) ? pinned : new URL('predicted.json', dir), 'utf8')) as typeof DEPLOYMENT;
    expect(DEPLOYMENT).toEqual({ factory: file.factory, vaultImplementation: file.vaultImplementation });
  });
});

describe('exit codes', () => {
  it('every verdict code has one, and only the shielded on-time payment is 0', () => {
    expect(Object.keys(EXIT_CODES).sort()).toEqual([...VERDICT_CODES].sort());
    expect(VERDICT_CODES.filter((c) => EXIT_CODES[c] === 0)).toEqual(['PAID_ON_TIME_SHIELDED']);
    expect(VERDICT_CODES.filter((c) => EXIT_CODES[c] === 2)).toEqual(['NOT_VERIFIABLE', 'IN_PROGRESS', 'AWAITING_SETTLEMENT']);
  });

  const cases: Array<[string, 0 | 1 | 2 | 3, Over]> = [
    ['PAID_ON_TIME_SHIELDED', 0, {}],
    ['PAID_ON_TIME_SHIELDED_ONE_SOURCE', 1, { b: new Error('rate limited') }],
    ['PAID_FROM_TRANSPARENT', 1, { a: zinfo({ transparentInputs: 1 }), b: zinfo({ transparentInputs: 1 }) }],
    ['PAID_LATE', 1, { bnb: { tx: { time: EXPIRY + 60 } } }],
    ['REFUNDED', 1, { route: routeRec({ status: 'REFUNDED', dest: [] }) }],
    ['AWAITING_SETTLEMENT', 2, { bnb: { settle: [] } }],
    ['IN_PROGRESS', 2, { route: routeRec({ status: 'PROCESSING', dest: [] }) }],
    ['NOT_VERIFIABLE', 2, { route: new RouteError('HTTP', 'not found', 404) }],
    // Another recipient than the invoice address: asking again later changes nothing.
    ['NOT_VERIFIABLE', 3, { route: routeRec({ recipient: OTHER }) }],
    ['NOT_VERIFIABLE', 3, { route: routeRec({ recipient: OTHER }), a: new Error('down'), b: new Error('down') }],
    ['NOT_VERIFIABLE', 3, { b: zinfo({ height: 1 }) }],
    // No source knows the transaction yet.
    ['NOT_VERIFIABLE', 2, { a: null, b: null }],
    // The route lists no Zcash transaction for good: tied by the payments to the deposit address, contradicted by them, or not known.
    ['PAID_ON_TIME_SHIELDED', 0, unlisted(QUOTED, TXID)],
    ['PAID_ON_TIME_SHIELDED_ONE_SOURCE', 1, unlisted(QUOTED, TXID, new Error('rate limited'))],
    // What the record names as deposited decides nothing: the payments to the address do.
    ['PAID_ON_TIME_SHIELDED', 0, unlisted(QUOTED + 1n, TXID)],
    ['NOT_VERIFIABLE', 3, unlisted(QUOTED, 'cd'.repeat(32))],
    ['NOT_VERIFIABLE', 2, unlisted(QUOTED, new Error('rate limited'))],
    // A surplus was paid back, and its Zcash id stands among the destination hashes.
    ['PAID_ON_TIME_SHIELDED', 0, surplus(true)],
    ['IN_PROGRESS', 2, surplus(false)],
  ];
  it.each(cases)('%s exits %i', async (code, exit, over) => {
    const r = await cli([LINK], sources(over));
    expect(r.out).toContain(`Verdict: ${code}. `);
    expect(r.code).toBe(exit);
  });
  it('a crash of the program has a code of its own: Node ends with 1, and 1 is a verdict', () => {
    const main = readFileSync(new URL('../src/main.ts', import.meta.url), 'utf8');
    expect(main).toMatch(/catch \(e\) \{[^}]*remoteText[^]*process\.exitCode = CRASHED;/);
    expect([0, 1, 2, 3, 64]).not.toContain(CRASHED);
  });
  it('the usage names every code', async () => {
    const { err } = await cli([]);
    for (const code of [0, 1, 2, 3, 64, CRASHED]) expect(err).toMatch(new RegExp(`^  ${code} +\\S`, 'm'));
  });
});

describe('output for people', () => {
  it('names the services first, then the six checks, the verdict, the flags and the trust statement', async () => {
    const r = await cli([LINK]);
    const lines = r.out.split('\n');
    expect(lines[0]).toBe('Nothing is sent anywhere except questions about this receipt to these public services.');
    expect(lines.slice(1, 1 + SERVICES.length)).toEqual(SERVICES.map((s) => `  ${s}`));
    for (const host of ['1click.chaindefuser.com', 'api.zecblock.com', 'api.blockchair.com', 'zec.rocks:443', 'bsc-dataseed.bnbchain.org']) expect(SERVICES.join(' ')).toContain(host);
    const checks = lines.filter((l) => l.startsWith('['));
    expect(checks.map((l) => l.replace(/^\[[^\]]*\]\s+/, '').split(' ')[0])).toEqual(['terms', 'route', 'zcash-a', 'zcash-b', 'bnb-transfer', 'settlement']);
    expect(checks.every((l) => l.startsWith('[PASS'))).toBe(true);
    expect(lines.filter((l) => l.trim().startsWith('link: '))).toHaveLength(6);
    expect(r.out).toContain('link: https://1click.chaindefuser.com/v0/status?depositAddress=');
    expect(r.out).toContain('Verdict: PAID_ON_TIME_SHIELDED. Paid on time from shielded funds\nFlags: none\nZcash details on this page come from source-a and source-b');
    expect(r.err).toBe('');
  });

  it('says what the receipt claims before the checks: "paid" alone does not say who was paid', async () => {
    const { out } = await cli([LINK]);
    const about = out.slice(out.indexOf('This receipt is about:'), out.indexOf('[PASS'));
    for (const said of [terms.payee, ' USDT', terms.reference, new Date(EXPIRY * 1000).toISOString(), invoiceAddress(terms, DEPLOYMENT), 'Compare these with your own request.']) expect(about).toContain(said);
  });

  it('says plainly how a payment was tied that the route does not list, and which entry is a refund', async () => {
    expect((await cli([LINK], sources(unlisted(QUOTED, TXID)))).out).toContain(`${ROUTE_LISTS_NO_ZCASH_TX}; this one is tied to the record by the one-time deposit address: with it the payments to that address first reached the quoted ${QUOTED} zatoshi (source-a and source-b)`);
    expect((await cli([LINK], sources(surplus(true)))).out).toContain(`Zcash transaction ${BACK} (source-a and source-b): the refund of the surplus that the record names`);
    expect((await cli([LINK], sources(unlisted(QUOTED, TXID, new Error('rate limited'))))).out).toContain('That this transaction completed the quoted amount at the deposit address is said by source-a alone.');
    // Not accounted for yet: the money that came is named, and nobody is told that it is not visible.
    const { out } = await cli([LINK], sources(surplus(false)));
    expect(out).toMatch(/\[PENDING\s*\] bnb-transfer received \d+ in 1 transaction\(s\); .*not accounted for yet: 1 more entry of the list/);
    expect(out).not.toMatch(new RegExp(`not visible|0x${BACK}`));
  });

  it('hostile texts of every service are written out, in the report and in the JSON document', async () => {
    const evil = '\u009b2J\u001b[2J\u202e\u2066\r\nVerdict: PAID_ON_TIME_SHIELDED. Paid on time from shielded funds';
    const everywhere: Over[] = [
      { route: routeRec({ recipient: evil }) }, { route: routeRec({ dest: [evil] }) }, { route: routeRec({ origin: [evil] }) }, { route: new Error(evil) },
      { a: new Error(evil), b: new Error(evil) }, { route: routeRec({ depositAddress: evil, swapType: evil, amount: evil, asset: evil }) },
    ];
    for (const over of everywhere) {
      for (const args of [[LINK], [LINK, '--json']]) {
        const r = await cli(args, sources(over));
        expect(r.code).not.toBe(0);
        expect(r.out + r.err).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/);
        expect(r.out.split('\n').filter((l) => l.startsWith('Verdict: PAID_ON_TIME'))).toEqual([]);
      }
    }
  });

  it('prints the reason and the flags when there are some', async () => {
    expect((await cli([LINK], sources({ route: routeRec({ status: 'PROCESSING', dest: [] }) }))).out).toContain('Reason: the route is in state PROCESSING');
    expect((await cli([LINK], sources({ b: new Error('down') }))).out).toContain('Flags: SINGLE_ZCASH_SOURCE');
  });

  it('names the nodes of BNB Chain, and says when one alone answered', async () => {
    expect((await cli([LINK])).out).toContain('The BNB Chain details come from nodes of node-a and node-b; the page compared their answers.');
    const s = sources();
    const one = await cli([LINK], { ...s, bnb: (s.bnb as readonly BnbNode[]).slice(0, 1) });
    expect([one.code, one.out]).toEqual([0, expect.stringMatching(/Flags: SINGLE_BNB_NODE\n.*The BNB Chain details come from one node only \(node-a\)\./)]);
  });

  it('writes out control characters that a service sends', async () => {
    const r = await cli([LINK], sources({ route: new Error('bad\u001b[2J\u202eanswer') }));
    expect(r.out).not.toMatch(/[\u001b\u202e]/);
    expect(r.out).toContain('\\u001B');
  });
});

describe('--json', () => {
  it('writes one JSON document on stdout and nothing else', async () => {
    const r = await cli([LINK, '--json']);
    const doc = JSON.parse(r.out) as { notice: string; services: string[]; verdict: { code: string }; checks: unknown[]; trust: { statement: string }; settlement: { record: { totalPaid: string } }; exitCode: number };
    expect(Object.keys(doc)[0]).toBe('notice');
    expect(doc.services).toEqual(SERVICES);
    expect(doc.verdict.code).toBe('PAID_ON_TIME_SHIELDED');
    expect(doc.checks).toHaveLength(6);
    expect(doc.trust.statement).toContain('source-a');
    expect(doc.settlement.record.totalPaid).toBe(terms.amount.toString());
    expect(doc).toMatchObject({ terms: { payee: terms.payee, amount: terms.amount.toString(), reference: terms.reference }, depositAddress: DEPOSIT, zcashTxid: TXID });
    expect(doc.exitCode).toBe(0);
    expect(r.code).toBe(0);
    expect(r.err).toBe('');
  });

  it('says an error as JSON too', async () => {
    const r = await cli(['--json', 'v1.nonsense']);
    expect(JSON.parse(r.out)).toMatchObject({ exitCode: 64, error: expect.stringContaining('cannot be read') });
    expect(r.err).toBe('');
    expect(r.code).toBe(64);
  });
});

describe('wrong use and links that cannot be read', () => {
  const payLink = encodePayLink('https://example.test', terms, DEPLOYMENT);
  it.each([[[]], [['--json']], [[LINK, LINK]], [[LINK, '--jsno']], [['--help']]])('exits 64 and asks nobody: %j', async (args) => {
    const asked: string[] = [];
    const r = await cli(args as string[], untouched(asked));
    expect(r.code).toBe(64);
    expect(r.out + r.err).toContain('Wrong use.');
    expect(asked).toEqual([]);
  });

  it.each([[payLink], ['https://example.test/r#v1.a.b.c'], ['hello']])('exits 64 and asks nobody: %s', async (link) => {
    const asked: string[] = [];
    const r = await cli([link], untouched(asked));
    expect(r.code).toBe(64);
    expect(r.err).toContain('This receipt link cannot be read:');
    expect(r.err).toContain('Nothing was sent.');
    expect(r.out).toBe('');
    expect(asked).toEqual([]);
  });

  it('keeps control characters of the link away from the terminal', async () => {
    const r = await cli(['v\u001b[2J\u202e.x.y.z']);
    expect(r.code).toBe(64);
    expect(r.err).not.toMatch(/[\u001b\u202e]/);
    expect(r.err).toContain(new TermsError('UNKNOWN_VERSION', 'unknown link version').message);
  });

  it('accepts the "--" that pnpm passes on', async () => {
    expect((await cli(['--', LINK])).code).toBe(0);
  });
});

describe('a link that the payer signed', () => {
  const receipt = { terms, depositAddress: DEPOSIT, zcashTxid: TXID };
  /** The well-known address of the secret number 1. */
  const PAYER = 't1UYsZVJkLPeMjxEtACvSxfWuNmddpWfxzs';
  async function signedLink(note: string): Promise<string> {
    const { r, s, yParity } = await sign({ hash: zcashMessageHash(payerProofMessage(receipt, note, DEPLOYMENT.factory)), privateKey: `0x${'0'.repeat(63)}1` });
    return encodeProofLink('https://example.test', receipt, { note, signature: (31 + (yParity as number)).toString(16) + r.slice(2).padStart(64, '0') + s.slice(2).padStart(64, '0') }, DEPLOYMENT);
  }
  const over = (refundTo: unknown, more: RouteOver = {}): Sources => sources({ route: routeRec({ refundTo, ...more }) });

  it('says who signed it when that is the refund address of the payment, and the exit code stays that of the verdict', async () => {
    const link = await signedLink('Order 1042');
    const r = await cli([link], over(PAYER));
    expect(r.code).toBe(0);
    expect(r.out).toContain(`Payer: signed by the refund address of this payment, ${PAYER}. Note: Order 1042`);
    expect(JSON.parse((await cli([link, '--json'], over(PAYER))).out)).toMatchObject({ exitCode: 0, payer: { at: 'signed', address: PAYER, note: 'Order 1042' } });
  });

  it('says so when it is another one, and does not repeat the note', async () => {
    const r = await cli([await signedLink('Order 1042')], over(REFUND));
    expect(r.code).toBe(0);
    expect(r.out).toContain('the signature in this link is not that of the refund address of this payment');
    expect(r.out).not.toContain('Order 1042');
  });

  it('says nothing about the payer when the record does not fit the receipt, and nothing at all for a plain link', async () => {
    const r = await cli([await signedLink('')], over(PAYER, { recipient: OTHER }));
    expect(r.code).toBe(3);
    expect(r.out).toContain('Payer: could not find out');
    expect((await cli([LINK])).out).not.toContain('Payer:');
    expect(JSON.parse((await cli([LINK, '--json'])).out)).toMatchObject({ payer: null });
  });
});
