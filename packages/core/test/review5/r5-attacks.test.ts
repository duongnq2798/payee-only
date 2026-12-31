// Review 5, attacks on the rules of SPEC draft 4 that do not read BNB Chain: R4-F1 (the sentence that names the Zcash
// sources), R4-F3 (an answer to a dry request carries no deposit address), R4-F10 (no other routing), R4-F4 (stale marks
// of the address lookups) and R4-F5 (Blockchair: the status code of the service, coinbase).
// EVERYTHING HERE IS SIMULATED or SYNTHETIC except the two recorded real answers named where they are read
// (test/fixtures/spike05-cipherscan-address-*.json). No network.
// A test here passes while the rule holds. Behaviour the SPEC does not decide is marked "CHARACTERISATION".
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { assessRefundAddress, blockchairAddressSource, zecblockAddressSource, MAX_ANSWER_AGE_SECONDS, ZCASH_INDEX_HEIGHT_FLOOR } from '../../src/linkability.js';
import { QuoteValidationError, RouteError, buildQuoteRequest, validateQuoteResponse, type QuoteRequest } from '../../src/route.js';
import { scriptToAddress } from '../../src/zcash/address.js';
import { SourceError, blockchairSource, type ZcashSource, type ZcashTxInfo } from '../../src/zcash/sources.js';
import { zcashPart } from '../two-nodes.js';
import {
  CHANGE_T, DEPOSIT, PIN, QUOTED, REFUND_T, TERMS, TXID, T_TRANSFER, blockchairBody, honestFacts, honestWorld, jsonFetch, line, setZcash, verifyWorld,
} from '../review4/sim.js';

const fixture = (name: string): any => JSON.parse(readFileSync(fileURLToPath(new URL(`../fixtures/${name}`, import.meta.url)), 'utf8'));

// ---------------------------------------------------------------------------------------------------------------------
describe('review 5, R4-F1: the sentence that names the Zcash sources follows the facts in use (SIMULATED sources)', () => {
  // What one SIMULATED source does: X reports the transaction as mined; Y reports it as mined with one more output (it
  // still pays the deposit address the quoted amount); U knows it but not as mined; N does not know it; E fails.
  type Does = 'X' | 'Y' | 'U' | 'N' | 'E';
  const DOES: Does[] = ['X', 'Y', 'U', 'N', 'E'];
  const X = (): ZcashTxInfo => ({ txid: TXID, version: 5, height: 3_702_800, blockTime: T_TRANSFER - 600, transparentInputs: 0, outputs: [{ address: DEPOSIT, valueZat: QUOTED }, { address: CHANGE_T, valueZat: 12_345n }], idCheckedFromBytes: false });
  const answerOf = (d: Does): ZcashTxInfo | null => {
    if (d === 'X') return X();
    if (d === 'Y') return { ...X(), outputs: [...X().outputs, { address: CHANGE_T, valueZat: 1n }] };
    if (d === 'U') return { ...X(), height: null, blockTime: null };
    if (d === 'N') return null;
    throw new SourceError('sim', 'SIMULATED failure');
  };
  const LABELS = ['Alder', 'Birch', 'Cedar', 'Dogwood'];
  const sourcesFor = (does: Does[]): ZcashSource[] => does.map((d, i) => ({ name: `sim-${i + 1}`, operator: `operator-${i + 1}`, label: LABELS[i] as string, getTx: async () => answerOf(d) }));

  /** The reading of SPEC section 7 written here, independent of the library. */
  function expectOf(does: Does[]): { code: string; single: boolean; used: number[]; must: RegExp[]; mustNot: RegExp[] } {
    const mined = does.map((d, i) => (d === 'X' || d === 'Y' ? i : -1)).filter((i) => i >= 0);
    const silent = does.map((d, i) => (d === 'U' || d === 'N' ? i : -1)).filter((i) => i >= 0);
    const failed = does.map((d, i) => (d === 'E' ? i : -1)).filter((i) => i >= 0);
    const named = (i: number): RegExp => new RegExp(`\\b${LABELS[i]}\\b`);
    const neverFailed = failed.map(named);
    if (mined.length === 0) return { code: 'NOT_VERIFIABLE', single: false, used: [], must: [/^No Zcash source confirmed the transaction\.$/], mustNot: [...LABELS.map((_l, i) => named(i))] };
    const a = mined[0] as number;
    const agree = mined.slice(1).filter((i) => does[i] === does[a]);
    const differ = mined.slice(1).filter((i) => does[i] !== does[a]);
    if (differ.length > 0) {
      return { code: 'NOT_VERIFIABLE', single: agree.length === 0, used: [a, ...agree], must: [/report different details of this transaction, so the Zcash payment is not confirmed\.$/, ...mined.map(named)], mustNot: [/come from/, ...neverFailed] };
    }
    if (agree.length > 0) {
      // two or more agree: named, never called unconfirmed; a source that answered without reporting it is added
      const must = [/^Zcash details on this page come from /, ...[a, ...agree].map(named), ...silent.map(named)];
      if (silent.length > 0) must.push(silent.length === 1 ? /answered and does not report the transaction as mined\.$/ : /answered and do not report the transaction as mined\.$/);
      return { code: 'PAID_ON_TIME_SHIELDED', single: false, used: [a, ...agree], must, mustNot: [/not confirmed/, /unconfirmed/i, /^Only /, ...neverFailed, ...(silent.length === 0 ? [/answered and/] : [])] };
    }
    if (silent.length > 0) {
      return { code: 'NOT_VERIFIABLE', single: true, used: [a], must: [new RegExp(`^${LABELS[a]} reports the transaction as mined; `), /so the Zcash payment is not confirmed by a second source\.$/, ...silent.map(named)], mustNot: [/come from/, ...neverFailed] };
    }
    return { code: 'PAID_ON_TIME_SHIELDED_ONE_SOURCE', single: true, used: [a], must: [new RegExp(`^Only ${LABELS[a]} answered, so the Zcash payment is not confirmed by a second source\\.$`)], mustNot: [/come from/, ...neverFailed] };
  }

  it('every combination of what three and four independent sources do (750 worlds): sentence, flag, sources in use and verdict agree with each other', async () => {
    const combos: Does[][] = [];
    for (const a of DOES) for (const b of DOES) for (const c of DOES) {
      combos.push([a, b, c]);
      for (const d of DOES) combos.push([a, b, c, d]);
    }
    expect(combos).toHaveLength(750);
    const wrong: string[] = [];
    const codes = new Set<string>();
    for (const does of combos) {
      const want = expectOf(does);
      const r = await verifyWorld(honestWorld(), sourcesFor(does));
      const s = zcashPart(r.trust.statement);
      codes.add(r.verdict.code);
      const problems: string[] = [];
      if (r.verdict.code !== want.code) problems.push(`verdict ${r.verdict.code}, want ${want.code}`);
      if (r.verdict.flags.includes('SINGLE_ZCASH_SOURCE') !== want.single) problems.push(`flag SINGLE_ZCASH_SOURCE ${!want.single}`);
      if (JSON.stringify(r.trust.zcashTxMapping) !== JSON.stringify(want.used.map((i) => `sim-${i + 1}`))) problems.push(`sources in use ${r.trust.zcashTxMapping.join(',')}`);
      for (const re of want.must) if (!re.test(s)) problems.push(`sentence lacks ${re}`);
      for (const re of want.mustNot) if (re.test(s)) problems.push(`sentence has ${re}`);
      // the sentence never contradicts the verdict: a paid verdict from two sources is never next to "not confirmed"
      if (r.verdict.code === 'PAID_ON_TIME_SHIELDED' && /not confirmed|^Only /.test(s)) problems.push('a two-source verdict next to an unconfirmed sentence');
      if (problems.length > 0) wrong.push(`[${does.join('')}] ${problems.join('; ')} | ${s} | ${line(r)}`);
    }
    expect(wrong.slice(0, 6), `${wrong.length} of ${combos.length} worlds`).toEqual([]);
    expect([...codes].sort()).toEqual(['NOT_VERIFIABLE', 'PAID_ON_TIME_SHIELDED', 'PAID_ON_TIME_SHIELDED_ONE_SOURCE']);
  }, 120_000);

  it('the exact sentences of the case of the finding and of its neighbours', async () => {
    const say = async (does: Does[]): Promise<string> => zcashPart((await verifyWorld(honestWorld(), sourcesFor(does))).trust.statement);
    // the finding: two agree, a third lags
    expect(await say(['X', 'X', 'N'])).toBe('Zcash details on this page come from Alder and Birch, public services run by others; the page compared their answers and did not check the Zcash chain itself. Cedar answered and does not report the transaction as mined.');
    expect(await say(['N', 'X', 'U', 'X'])).toBe('Zcash details on this page come from Birch and Dogwood, public services run by others; the page compared their answers and did not check the Zcash chain itself. Alder and Cedar answered and do not report the transaction as mined.');
    expect(await say(['X', 'X', 'E'])).toBe('Zcash details on this page come from Alder and Birch, public services run by others; the page compared their answers and did not check the Zcash chain itself.');
    expect(await say(['X', 'N', 'E'])).toBe('Alder reports the transaction as mined; Birch answered and does not, so the Zcash payment is not confirmed by a second source.');
    expect(await say(['E', 'X', 'E'])).toBe('Only Birch answered, so the Zcash payment is not confirmed by a second source.');
    expect(await say(['X', 'Y', 'X'])).toBe('Alder and Cedar and Birch answered and report different details of this transaction, so the Zcash payment is not confirmed.');
    expect(await say(['U', 'N', 'E'])).toBe('No Zcash source confirmed the transaction.');
  });

  it('one service under two spellings stays one source: the flag is set and the sentence names it once', async () => {
    const twice: ZcashSource[] = [
      { name: 'sim-1', operator: 'Operator-One', label: 'Alder', getTx: async () => X() },
      { name: ' SIM-1 ', operator: 'another', label: 'Birch', getTx: async () => X() },
      { name: 'sim-3', operator: '  operator-one', label: 'Cedar', getTx: async () => X() },
    ];
    const r = await verifyWorld(honestWorld(), twice);
    expect(r.verdict, line(r)).toMatchObject({ code: 'PAID_ON_TIME_SHIELDED_ONE_SOURCE', flags: ['SINGLE_ZCASH_SOURCE'] });
    expect(zcashPart(r.trust.statement)).toBe('Only Alder answered, so the Zcash payment is not confirmed by a second source.');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('review 5, R4-F3 and R4-F10: quote validation through the public functions (SIMULATED answers)', () => {
  const NOW = Date.parse('2027-01-14T09:00:00.000Z'); // 23 hours before the expiry of the SIMULATED terms
  const T3 = scriptToAddress(`a914${'d4'.repeat(20)}87`) as string;
  const requestOf = (dry: boolean): QuoteRequest => buildQuoteRequest({ terms: TERMS, ...PIN, refundTo: REFUND_T, dry, now: NOW });
  const answerOf = (request: QuoteRequest, quote: Record<string, unknown> = {}, echo: Record<string, unknown> = {}): any => ({
    timestamp: '2027-01-14T09:00:01.000Z',
    quoteRequest: { ...request, appFees: [], confidentiality: 'public', referral: null, virtualChainRecipient: null, virtualChainRefundRecipient: null, ...echo },
    quote: {
      amountIn: QUOTED.toString(), amountInFormatted: '0.0165', minAmountIn: '1633500', amountOut: TERMS.amount.toString(), minAmountOut: TERMS.amount.toString(), timeEstimate: 460,
      ...(request.dry ? {} : { depositAddress: DEPOSIT, deadline: '2027-01-17T09:00:00.000Z', timeWhenInactive: '2027-01-17T09:00:00.000Z' }), ...quote,
    },
  });
  const run = (request: QuoteRequest, answer: unknown, indicative?: bigint): { ok: true; deposit: string | null } | { ok: false; codes: string[] } => {
    try {
      return { ok: true, deposit: validateQuoteResponse(request, answer, { terms: TERMS, ...PIN, now: NOW, indicativeAmountIn: indicative }).depositAddress };
    } catch (e) {
      if (e instanceof QuoteValidationError) return { ok: false, codes: e.problems.map((p) => p.code) };
      if (e instanceof RouteError) return { ok: false, codes: [`threw ${e.code}`] };
      throw e;
    }
  };

  it('the honest answers: a dry one gives no deposit address, a real one gives its address', () => {
    expect(run(requestOf(true), answerOf(requestOf(true)))).toEqual({ ok: true, deposit: null });
    expect(run(requestOf(true), answerOf(requestOf(true), { depositAddress: null }))).toEqual({ ok: true, deposit: null });
    expect(run(requestOf(false), answerOf(requestOf(false)), QUOTED)).toEqual({ ok: true, deposit: DEPOSIT });
    expect(run(requestOf(false), answerOf(requestOf(false), { depositAddress: T3 }), QUOTED)).toEqual({ ok: true, deposit: T3 });
  });

  it('R4-F3: an answer to a dry request that carries a deposit address is refused, whatever the address and with or without the indicative amount', () => {
    const dry = requestOf(true);
    for (const indicative of [undefined, QUOTED, 1n, QUOTED * 1000n]) {
      for (const address of [DEPOSIT, T3, REFUND_T]) expect(run(dry, answerOf(dry, { depositAddress: address }), indicative), `${address} ${indicative}`).toMatchObject({ ok: false, codes: expect.arrayContaining(['DRY_DEPOSIT_ADDRESS']) });
    }
    expect(run(dry, answerOf(dry, { depositAddress: DEPOSIT }))).toEqual({ ok: false, codes: ['DRY_DEPOSIT_ADDRESS'] });
    // something that is no address is refused as well, under the older code
    for (const junk of ['', ' ', 't1notAnAddress', `${DEPOSIT} `, DEPOSIT.toLowerCase(), 0, false, true, {}, [], [DEPOSIT], { address: DEPOSIT }]) expect(run(dry, answerOf(dry, { depositAddress: junk })), JSON.stringify(junk)).toEqual({ ok: false, codes: ['DEPOSIT_ADDRESS'] });
    // an echo that says "not dry" does not open the door
    expect(run(dry, answerOf(dry, { depositAddress: DEPOSIT, deadline: '2027-01-17T09:00:00.000Z' }, { dry: false }), QUOTED)).toEqual({ ok: false, codes: ['DRY', 'DRY_DEPOSIT_ADDRESS'] });
  });

  it('R4-F3 as a property: a deposit address comes out only of a request that is not dry, with the indicative amount given and kept', () => {
    const out: string[] = [];
    let returned = 0;
    for (const dryFlag of [true, false, 'true', 'false', 1, 0, null, undefined] as unknown[]) {
      for (const indicative of [undefined, QUOTED, (QUOTED * 100n) / 111n]) {
        for (const address of [undefined, null, DEPOSIT, T3, 'junk']) {
          for (const echoDry of ['same', 'flipped']) {
            const base = requestOf(dryFlag === true);
            const request = { ...base, dry: dryFlag } as unknown as QuoteRequest;
            const answer = answerOf(base, { depositAddress: address, deadline: '2027-01-17T09:00:00.000Z' }, { dry: echoDry === 'same' ? dryFlag : !dryFlag });
            const got = run(request, answer, indicative);
            if (got.ok && got.deposit !== null) {
              returned++;
              const allowed = dryFlag === false && indicative === QUOTED && (address === DEPOSIT || address === T3) && echoDry === 'same';
              if (!allowed) out.push(`${String(dryFlag)}/${String(indicative)}/${String(address)}/${echoDry}`);
            }
          }
        }
      }
    }
    expect(out).toEqual([]);
    expect(returned).toBe(2);
  });

  const KEYS = [['virtualChainRecipient', 'VIRTUAL_CHAIN_RECIPIENT'], ['virtualChainRefundRecipient', 'VIRTUAL_CHAIN_REFUND_RECIPIENT'], ['customRecipientMsg', 'CUSTOM_RECIPIENT_MSG']] as const;
  it('R4-F10: each of the three routing keys is refused in the echo and in the request the caller holds, for every value that is not null', () => {
    for (const dry of [true, false]) {
      const request = requestOf(dry);
      const indicative = dry ? undefined : QUOTED;
      for (const [key, code] of KEYS) {
        for (const value of ['account.near', '', ' ', 0, 1, false, true, {}, [], ['x'], { a: null }, '0x0000000000000000000000000000000000000000']) {
          const what = `${key} ${JSON.stringify(value)} dry ${dry}`;
          expect(run(request, answerOf(request, {}, { [key]: value }), indicative), `echo ${what}`).toEqual({ ok: false, codes: [code] });
          expect(run({ ...request, [key]: value } as unknown as QuoteRequest, answerOf(request), indicative), `request ${what}`).toEqual({ ok: false, codes: [code] });
          expect(run({ ...request, [key]: value } as unknown as QuoteRequest, answerOf(request, {}, { [key]: value }), indicative), `both ${what}`).toEqual({ ok: false, codes: [code, code] });
        }
        // null and absent pass on both sides (the synthetic status record echoes the two virtual-chain keys as null)
        expect(run({ ...request, [key]: null } as unknown as QuoteRequest, answerOf(request, {}, { [key]: null }), indicative).ok).toBe(true);
        const absent = answerOf(request);
        delete absent.quoteRequest[key];
        expect(run(request, absent, indicative).ok).toBe(true);
      }
      // all three at once: three problems, one per key
      expect(run(request, answerOf(request, {}, { virtualChainRecipient: 'a', virtualChainRefundRecipient: 'b', customRecipientMsg: 'c' }), indicative)).toEqual({ ok: false, codes: KEYS.map((k) => k[1]) });
    }
  });
  it('R4-F10: a key that is not an own property of the echo is seen as well, and the problem text is bounded by what was sent', () => {
    const request = requestOf(true);
    const inherited = answerOf(request);
    inherited.quoteRequest = Object.assign(Object.create({ customRecipientMsg: 'inherited' }), inherited.quoteRequest);
    expect(run(request, inherited)).toEqual({ ok: false, codes: ['CUSTOM_RECIPIENT_MSG'] });
    // the referral key is not one of the three: the synthetic status record carries it as null, and a value passes
    expect(run(request, answerOf(request, {}, { referral: 'someone' })).ok).toBe(true);
  });
  it('CHARACTERISATION (R4-F10): only the three spellings of the SPEC are looked at; another spelling of the same key passes', () => {
    const request = requestOf(true);
    for (const key of ['VirtualChainRecipient', 'virtualchainrecipient', 'virtual_chain_recipient', 'customRecipientMessage', 'virtualChainRecipient ']) expect(run(request, answerOf(request, {}, { [key]: 'account.near' })), key).toEqual({ ok: true, deposit: null });
  });
  it('the synthetic status record (test/fixtures/route-status-unfunded-synthetic.json) echoes the two virtual-chain keys as null: an honest echo of that shape passes', () => {
    const echo = fixture('route-status-unfunded-synthetic.json').response.quoteResponse.quoteRequest as Record<string, unknown>;
    expect([echo.virtualChainRecipient, echo.virtualChainRefundRecipient, echo.customRecipientMsg, echo.referral]).toEqual([null, null, undefined, null]);
    const request = requestOf(false);
    // every key of the synthetic echo that the request of the SPEC does not carry, with its value
    const extra = Object.fromEntries(Object.entries(echo).filter(([k]) => !(k in request)));
    expect(Object.keys(extra).sort()).toEqual(['appFees', 'confidentiality', 'referral', 'virtualChainRecipient', 'virtualChainRefundRecipient']);
    expect(run(request, answerOf(request, {}, extra), QUOTED)).toEqual({ ok: true, deposit: DEPOSIT });
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('review 5, R4-F4: stale marks of the address lookups (the recorded real ZecBlock answers, edited; Blockchair answers SIMULATED)', () => {
  const unusedFx = fixture('spike05-cipherscan-address-unused.json').body;
  const usedFx = fixture('spike05-cipherscan-address-used.json').body;
  const ADDR = unusedFx.data.address as string;
  const zb = async (edit: (b: any) => void, opts: { minIndexedHeight?: number } = {}): Promise<{ outcome: string; detail: string }> => {
    const b = structuredClone(unusedFx);
    edit(b);
    return zecblockAddressSource(jsonFetch(b), opts).lookup(ADDR);
  };
  const bcBody = (context: Record<string, unknown>, over: Record<string, unknown> = {}): unknown => ({
    data: { [ADDR]: { address: { type: null, script_hex: '', balance: 0, received: 0, spent: 0, output_count: 0, unspent_output_count: 0, first_seen_receiving: null, last_seen_receiving: null, first_seen_spending: null, last_seen_spending: null, scripthash_type: null, transaction_count: 0, ...over }, transactions: [], utxo: [] } },
    context: { code: 200, state: 3_702_950, ...context },
  });
  const bc = async (context: Record<string, unknown>, over: Record<string, unknown> = {}): Promise<string> => (await blockchairAddressSource(jsonFetch(bcBody(context, over))).lookup(ADDR)).outcome;

  it('the recorded real answers, untouched: unused is "no history seen", used is "has history"', async () => {
    expect((await zb(() => {})).outcome).toBe('NO_HISTORY_SEEN');
    expect((await zecblockAddressSource(jsonFetch(usedFx)).lookup(usedFx.data.address)).outcome).toBe('HAS_HISTORY');
    // what the recorded answer carries in the fields the stale marks read
    expect(unusedFx.meta).toMatchObject({ source: { indexedHeight: null, observedAt: null }, cache: { status: 'unknown', ageSeconds: null }, freshness: { status: 'unknown', ageSeconds: null } });
    expect(unusedFx.meta.stale).toBeUndefined();
  });

  it('every stale mark of the SPEC list turns "no history seen" into "could not check"', async () => {
    const marks: Array<[string, (b: any) => void]> = [
      ['meta.stale true', (b) => void (b.meta.stale = true)],
      ['freshness status "stale"', (b) => void (b.meta.freshness.status = 'stale')],
      ['freshness status "fresh" (not a recorded value)', (b) => void (b.meta.freshness.status = 'fresh')],
      ['freshness status "live"', (b) => void (b.meta.freshness.status = 'live')],
      ['freshness status "ok"', (b) => void (b.meta.freshness.status = 'ok')],
      ['freshness status ""', (b) => void (b.meta.freshness.status = '')],
      ['freshness status "UNKNOWN"', (b) => void (b.meta.freshness.status = 'UNKNOWN')],
      ['freshness status "unknown " (a space)', (b) => void (b.meta.freshness.status = 'unknown ')],
      ['freshness status null', (b) => void (b.meta.freshness.status = null)],
      ['freshness status 0', (b) => void (b.meta.freshness.status = 0)],
      ['freshness status a list', (b) => void (b.meta.freshness.status = ['unknown'])],
      ['freshness ageSeconds 901', (b) => void (b.meta.freshness.ageSeconds = MAX_ANSWER_AGE_SECONDS + 1)],
      ['freshness ageSeconds 900.5', (b) => void (b.meta.freshness.ageSeconds = MAX_ANSWER_AGE_SECONDS + 0.5)],
      ['cache ageSeconds 901', (b) => void (b.meta.cache.ageSeconds = MAX_ANSWER_AGE_SECONDS + 1)],
      ['cache ageSeconds 1e12', (b) => void (b.meta.cache.ageSeconds = 1e12)],
      ['source index height one below the floor', (b) => void (b.meta.source.indexedHeight = ZCASH_INDEX_HEIGHT_FLOOR - 1)],
      ['source index height 0', (b) => void (b.meta.source.indexedHeight = 0)],
    ];
    for (const [name, edit] of marks) expect((await zb(edit)).outcome, name).toBe('COULD_NOT_CHECK');
    // and none of them hides use: a used address stays "has history" with every mark
    for (const [name, edit] of marks) {
      const b = structuredClone(usedFx);
      edit(b);
      expect((await zecblockAddressSource(jsonFetch(b)).lookup(usedFx.data.address)).outcome, name).toBe('HAS_HISTORY');
    }
  });

  it('the boundaries: an age of 900 seconds, an age of zero and a source index at the floor are current', async () => {
    const current: Array<[string, (b: any) => void]> = [
      ['freshness ageSeconds 900', (b) => void (b.meta.freshness.ageSeconds = MAX_ANSWER_AGE_SECONDS)],
      ['cache ageSeconds 900', (b) => void (b.meta.cache.ageSeconds = MAX_ANSWER_AGE_SECONDS)],
      ['ageSeconds 0 in both', (b) => void ((b.meta.freshness.ageSeconds = 0), (b.meta.cache.ageSeconds = 0))],
      ['source index height at the floor', (b) => void (b.meta.source.indexedHeight = ZCASH_INDEX_HEIGHT_FLOOR)],
      ['meta.stale false', (b) => void (b.meta.stale = false)],
    ];
    for (const [name, edit] of current) expect((await zb(edit)).outcome, name).toBe('NO_HISTORY_SEEN');
    // an age or a height that cannot be read is not an age of zero
    for (const [name, edit] of [
      ['ageSeconds "0"', (b: any) => void (b.meta.freshness.ageSeconds = '0')],
      ['ageSeconds -1', (b: any) => void (b.meta.cache.ageSeconds = -1)],
      ['ageSeconds true', (b: any) => void (b.meta.cache.ageSeconds = true)],
      ['source index height "3702950"', (b: any) => void (b.meta.source.indexedHeight = '3702950')],
      ['source index height 3702950.5', (b: any) => void (b.meta.source.indexedHeight = 3_702_950.5)],
    ] as Array<[string, (b: any) => void]>) expect((await zb(edit)).outcome, name).toBe('COULD_NOT_CHECK');
  });

  it('a floor passed by the caller applies to the index of the answer and to the index of the data source', async () => {
    const top = unusedFx.meta.indexedHeight as number;
    expect((await zb(() => {}, { minIndexedHeight: top })).outcome).toBe('NO_HISTORY_SEEN');
    expect((await zb(() => {}, { minIndexedHeight: top + 1 })).outcome).toBe('COULD_NOT_CHECK');
    expect((await zb((b) => void (b.meta.source.indexedHeight = top - 1), { minIndexedHeight: top })).outcome).toBe('COULD_NOT_CHECK');
    expect((await zb((b) => void (b.meta.source.indexedHeight = top), { minIndexedHeight: top })).outcome).toBe('NO_HISTORY_SEEN');
  });

  it('Blockchair: context.cache.live false is the stale mark; the service code and the index height are required as before', async () => {
    expect(await bc({})).toBe('NO_HISTORY_SEEN');
    expect(await bc({ cache: { live: true, duration: 60, since: '2026-12-22 06:00:00', until: '2026-12-22 06:01:00', time: null } })).toBe('NO_HISTORY_SEEN');
    expect(await bc({ cache: { live: false, duration: 60 } })).toBe('COULD_NOT_CHECK');
    expect(await bc({ cache: { live: false } }, { received: 5, output_count: 1 })).toBe('HAS_HISTORY');
    for (const context of [{ code: 201 }, { code: '200' }, { code: null }, { state: ZCASH_INDEX_HEIGHT_FLOOR - 1 }, { state: null }]) expect(await bc(context), JSON.stringify(context)).toBe('COULD_NOT_CHECK');
  });

  it('assessRefundAddress: a stale ZecBlock answer is not believed and the next source is asked; when that one is not live either, the result is "could not check"', async () => {
    const world = (zecblockEdit: (b: any) => void, blockchairContext: Record<string, unknown>): { fetch: typeof fetch; asked: string[] } => {
      const asked: string[] = [];
      const f = (async (url: unknown) => {
        asked.push(String(url).includes('zecblock') ? 'zecblock' : 'blockchair');
        const b = structuredClone(unusedFx);
        zecblockEdit(b);
        return new Response(JSON.stringify(String(url).includes('zecblock') ? b : bcBody(blockchairContext)), { status: 200 });
      }) as unknown as typeof fetch;
      return { fetch: f, asked };
    };
    const fresh = world(() => {}, {});
    expect(await assessRefundAddress(ADDR, fresh.fetch)).toMatchObject({ outcome: 'NO_HISTORY_SEEN', hasHistory: false, source: 'zecblock' });
    expect(fresh.asked).toEqual(['zecblock']); // the second service never learns the address

    const staleThenLive = world((b) => void (b.meta.freshness.status = 'stale'), { cache: { live: true } });
    const a = await assessRefundAddress(ADDR, staleThenLive.fetch);
    expect(a).toMatchObject({ outcome: 'NO_HISTORY_SEEN', hasHistory: false, source: 'blockchair' });
    expect(a.answers.map((x) => [x.source, x.outcome])).toEqual([['zecblock', 'COULD_NOT_CHECK'], ['blockchair', 'NO_HISTORY_SEEN']]);
    expect(a.answers[0]!.detail).toBe('the answer is marked stale (meta.freshness)');

    const staleBoth = world((b) => void (b.meta.cache.ageSeconds = 86_400), { cache: { live: false } });
    const b = await assessRefundAddress(ADDR, staleBoth.fetch);
    expect(b).toMatchObject({ outcome: 'COULD_NOT_CHECK', hasHistory: null, source: null, txCount: null });
    expect(b.answers.map((x) => x.detail)).toEqual(['the answer says it is more than 900 seconds old (meta.cache.ageSeconds)', 'the answer is marked as not live (context.cache.live is false)']);
    expect(staleBoth.asked).toEqual(['zecblock', 'blockchair']);
  });

  // Draft 5 (A5): this was ONE test, "CHARACTERISATION (beyond the SPEC list): other spellings
  // of "not current" are still read as current", with 13 cases that all gave NO_HISTORY_SEEN. SPEC draft 5 (section 7,
  // "Linkability") widens the list of stale marks by three rules. The 13 cases are split: the 7 that the three rules
  // cover now expect COULD_NOT_CHECK; the other 6 keep the outcome they had and are named as open points (SPEC
  // section 10, "Stale marks not applied").
  it('Draft 5: the stale marks written wider (meta.stale other than false; a freshness or cache part that is no object; Blockchair cache that is no object or live other than true) give COULD_NOT_CHECK', async () => {
    const zbStale: Array<[string, (b: any) => void]> = [
      ['meta.stale "true" (a text)', (b) => void (b.meta.stale = 'true')], // rule 1: any value other than the boolean false
      ['meta.stale 1', (b) => void (b.meta.stale = 1)], // rule 1
      ['meta.freshness a bare text "outdated"', (b) => void (b.meta.freshness = 'outdated')], // rule 2: present and not an object
    ];
    const seen: Record<string, string> = {};
    for (const [name, edit] of zbStale) seen[name] = (await zb(edit)).outcome;
    expect(seen).toEqual(Object.fromEntries(zbStale.map(([name]) => [name, 'COULD_NOT_CHECK'])));
    // rule 3, Blockchair: context.cache.live present with any value other than the boolean true; context.cache not an object
    const bcStale = [{ cache: { live: 'false' } }, { cache: { live: 0 } }, { cache: { live: null } }, { cache: 'stale' }];
    for (const context of bcStale) expect(await bc(context), JSON.stringify(context)).toBe('COULD_NOT_CHECK');
    // none of them hides use: a used address stays "has history" with every ZecBlock mark
    for (const [name, edit] of zbStale) {
      const b = structuredClone(usedFx);
      edit(b);
      expect((await zecblockAddressSource(jsonFetch(b)).lookup(usedFx.data.address)).outcome, name).toBe('HAS_HISTORY');
    }
  });
  it('Draft 5, OPEN POINTS (SPEC section 10, "Stale marks not applied"): these other spellings of "not current" are still read as current', async () => {
    // Kept as they were: a freshness part that is absent; fields the recorded answers do not carry (lagBlocks, a cache
    // status); the age of generatedAt and observedAt and of a Blockchair cache window, which would need the caller's clock.
    const zbPass: Array<[string, (b: any) => void]> = [
      ['meta.cache.status "expired"', (b) => void (b.meta.cache.status = 'expired')],
      ['meta.freshness absent', (b) => void delete b.meta.freshness],
      ['meta.freshness.lagBlocks 5000', (b) => void (b.meta.freshness.lagBlocks = 5000)],
      ['meta.generatedAt a year old', (b) => void (b.meta.generatedAt = '2025-12-22T06:26:44.461Z')],
      ['meta.source.observedAt a year old', (b) => void (b.meta.source.observedAt = '2025-12-22T06:26:44.461Z')],
    ];
    const seen: Record<string, string> = {};
    for (const [name, edit] of zbPass) seen[name] = (await zb(edit)).outcome;
    expect(seen).toEqual(Object.fromEntries(zbPass.map(([name]) => [name, 'NO_HISTORY_SEEN'])));
    const bcPass = [{ cache: { live: true, since: '2025-01-01 00:00:00', until: '2025-01-01 00:01:00' } }];
    for (const context of bcPass) expect(await bc(context), JSON.stringify(context)).toBe('NO_HISTORY_SEEN');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
describe('review 5, R4-F5: a Blockchair transaction answer needs the service code 200, and a coinbase counts as one transparent input (SIMULATED answers)', () => {
  const get = async (edit: (b: any) => void, http = 200): Promise<ZcashTxInfo | null | string> => {
    const b = blockchairBody(TXID, honestFacts());
    edit(b);
    return blockchairSource(jsonFetch(b, http)).getTx(TXID).then((i) => i, (e) => `error: ${(e as Error).message}`);
  };
  it('the honest answer is read; without the service code 200 nothing is read, whatever the data says', async () => {
    expect(await get(() => {})).toMatchObject({ txid: TXID, height: 3_702_800, transparentInputs: 0 });
    const contexts: Array<[string, unknown]> = [
      ['absent', undefined], ['null', null], ['a text', 'ok'], ['a number', 200], ['a list', [{ code: 200 }]], ['empty', {}], ['code "200"', { code: '200' }], ['code 201', { code: 201 }], ['code 404', { code: 404 }],
      ['code 430', { code: 430 }], ['code null', { code: null }], ['code true', { code: true }], ['code [200]', { code: [200] }], ['code nested', { context: { code: 200 } }], ['code 200.5', { code: 200.5 }],
    ];
    for (const [name, context] of contexts) {
      for (const data of ['keep', null, {}, []] as const) {
        const got = await get((b) => {
          if (context === undefined) delete b.context;
          else b.context = context;
          if (data !== 'keep') b.data = data;
        });
        // never the transaction, and never "the transaction is unknown" (null)
        expect(typeof got === 'string' && got.startsWith('error: blockchair: '), `${name} / data ${JSON.stringify(data)}: ${JSON.stringify(got)}`).toBe(true);
      }
    }
    // with the code 200, an answer without the entry is "unknown"
    expect(await get((b) => void (b.data = {}))).toBeNull();
    expect(await get((b) => void (b.data = null))).toBeNull();
  });
  it('through verifyReceipt: a Blockchair answer without the code is "did not answer" (one source), never "does not know the transaction"', async () => {
    for (const context of [undefined, { code: 430 }, {}]) {
      const w = honestWorld();
      (w.blockchair.body as any).context = context;
      const r = await verifyWorld(w);
      expect(line(r), JSON.stringify(context)).toMatch(/^PAID_ON_TIME_SHIELDED_ONE_SOURCE \[terms:pass route:pass zcash-a:pass zcash-b:unavailable bnb-transfer:pass settlement:pass\] \{SINGLE_ZCASH_SOURCE\}$/);
      expect(zcashPart(r.trust.statement)).toBe('Only ZecBlock answered, so the Zcash payment is not confirmed by a second source.');
    }
  });
  it('coinbase: one transparent input, in every shape the count can take; a value that is neither true nor false is refused', async () => {
    expect(await get((b) => void (b.data[TXID].transaction.is_coinbase = true))).toMatchObject({ transparentInputs: 1 });
    const one = (b: any): void => {
      const e = b.data[TXID];
      e.transaction.is_coinbase = true;
      e.transaction.input_count = 1;
      e.inputs = [{ transaction_hash: '00'.repeat(32), index: 4294967295, recipient: null, value: 0 }];
    };
    expect(await get(one)).toMatchObject({ transparentInputs: 1 });
    // Draft 5 (R5-F1): a count of one with no input listed is the form of the live service; any other count is refused
    expect(await get((b) => void ((b.data[TXID].transaction.is_coinbase = true), (b.data[TXID].transaction.input_count = 1)))).toMatchObject({ transparentInputs: 1 });
    expect(await get((b) => void ((b.data[TXID].transaction.is_coinbase = true), (b.data[TXID].transaction.input_count = 2)))).toBe('error: blockchair: input_count 2 differs from the 0 input(s) listed');
    for (const v of ['true', 'false', 1, 0, 'yes', {}, []]) expect(await get((b) => void (b.data[TXID].transaction.is_coinbase = v)), JSON.stringify(v)).toBe('error: blockchair: is_coinbase is neither true nor false');
    // not a coinbase: the count is the count
    for (const v of [false, null, undefined]) expect(await get((b) => void (b.data[TXID].transaction.is_coinbase = v)), String(v)).toMatchObject({ transparentInputs: 0 });
  });
  it('through verifyReceipt: a coinbase is never "paid from shielded funds", from one source or from two', async () => {
    // Blockchair alone
    const alone = honestWorld();
    (alone.blockchair.body as any).data[TXID].transaction.is_coinbase = true;
    const a = await verifyWorld(alone, [blockchairSource(jsonFetch(alone.blockchair.body))]);
    expect(line(a)).toBe('PAID_FROM_TRANSPARENT [terms:pass route:pass zcash-a:fail zcash-b:unavailable bnb-transfer:pass settlement:pass] {FUNDED_FROM_TRANSPARENT,SINGLE_ZCASH_SOURCE}');
    // ZecBlock (the bytes carry one transparent input, as the bytes of a coinbase do) and Blockchair (coinbase, no input listed) agree
    const both = honestWorld();
    setZcash(both, { ...honestFacts(), transparentInputs: 1 });
    const said = (both.blockchair.body as any).data[both.txid];
    Object.assign(said.transaction, { is_coinbase: true, input_count: 0 });
    said.inputs = [];
    const b = await verifyWorld(both);
    expect(line(b)).toBe('PAID_FROM_TRANSPARENT [terms:pass route:pass zcash-a:fail zcash-b:fail bnb-transfer:pass settlement:pass] {FUNDED_FROM_TRANSPARENT}');
    // ZecBlock says no transparent input, Blockchair says coinbase: they differ, nothing is stated
    const differ = honestWorld();
    (differ.blockchair.body as any).data[TXID].transaction.is_coinbase = true;
    const d = await verifyWorld(differ);
    expect(d.verdict, line(d)).toMatchObject({ code: 'NOT_VERIFIABLE', reason: 'Zcash sources disagree: zecblock and blockchair report different heights, transparent inputs or outputs' });
  });
});
