import { USDT_BNB, decodePayLink } from '@zecpay/core';
import { describe, expect, it } from 'vitest';
import { LIMITS, SIMULATION_PREFIX } from '../../src/config.js';
import { checkDraft, createRequest } from '../../src/payee/draft.js';
import type { Draft, RequestFacts } from '../../src/types.js';
import { testClock } from '../clock.js';
import { DEPLOYMENT, ORIGIN, PAYEE, fakeChain, fakePage, hashOf, usdt } from './world.js';

const NOW = Date.UTC(2027, 0, 5, 9);
const S = NOW / 1000;
const draft = (over: Partial<Draft> = {}): Draft => ({ payee: PAYEE, amount: '25.5', expiry: S + 86_400, reference: 'Invoice 7', ...over });
const check = (over: Partial<Draft> = {}, now = NOW) => checkDraft(draft(over), { now, deployment: DEPLOYMENT, simulated: false });
const codes = (over: Partial<Draft>, now = NOW) => check(over, now).problems.map((p) => `${p.field}:${p.code}`);

describe('checkDraft: payee', () => {
  it('takes the checksummed address, and gives one in a single case its checksum', () => {
    for (const payee of [PAYEE, PAYEE.toLowerCase(), `0x${PAYEE.slice(2).toUpperCase()}`, ` ${PAYEE} `]) expect(check({ payee }).terms?.payee).toBe(PAYEE);
  });
  it('refuses mixed case with a wrong checksum and says why', () => {
    const wrong = PAYEE.replace('C5', 'c5');
    expect(wrong).not.toBe(PAYEE);
    expect(codes({ payee: wrong })).toEqual(['payee:PAYEE_CHECKSUM']);
    expect(check({ payee: wrong }).problems[0]?.text).toContain('one character may be wrong');
  });
  it('refuses what is no address', () => {
    expect(codes({ payee: '' })).toEqual(['payee:PAYEE_EMPTY']);
    for (const payee of [PAYEE.slice(0, -1), `${PAYEE}0`, PAYEE.slice(2), `0X${PAYEE.slice(2)}`, `0x${'g'.repeat(40)}`]) expect(codes({ payee })).toEqual(['payee:PAYEE_FORM']);
  });
  it('refuses the zero address, the token, the factory and the vault implementation, in any case', () => {
    expect(codes({ payee: `0x${'0'.repeat(40)}` })).toEqual(['payee:PAYEE_ZERO']);
    expect(codes({ payee: USDT_BNB.toLowerCase() })).toEqual(['payee:PAYEE_TOKEN']);
    expect(codes({ payee: DEPLOYMENT.factory.toLowerCase() })).toEqual(['payee:PAYEE_CONTRACT']);
    expect(codes({ payee: DEPLOYMENT.vaultImplementation })).toEqual(['payee:PAYEE_CONTRACT']);
  });
});

describe('checkDraft: amount', () => {
  it('reads the digits exactly', () => {
    expect(check({ amount: '1.500001' }).terms?.amount).toBe(1_500_001_000_000_000_000n);
    expect(check({ amount: '0000025' }).terms?.amount).toBe(usdt('25'));
  });
  it('takes both limits and refuses one step beyond', () => {
    expect(LIMITS.minRequest).toBe(usdt('1.5'));
    expect(LIMITS.maxRequest).toBe(usdt('500'));
    expect(codes({ amount: '1.5' })).toEqual([]);
    expect(codes({ amount: '500' })).toEqual([]);
    expect(codes({ amount: '1.499999' })).toEqual(['amount:AMOUNT_SMALL']);
    expect(codes({ amount: '500.000001' })).toEqual(['amount:AMOUNT_LARGE']);
    expect(codes({ amount: '10000000' })).toEqual(['amount:AMOUNT_LARGE']);
  });
  it('refuses a comma with the hint to use a point', () => {
    expect(codes({ amount: '25,50' })).toEqual(['amount:AMOUNT_COMMA']);
    expect(check({ amount: '25,50' }).problems[0]?.text).toContain('Use a point');
  });
  it('refuses every other form', () => {
    expect(codes({ amount: ' ' })).toEqual(['amount:AMOUNT_EMPTY']);
    for (const amount of ['25.', '.5', '1e2', '-25', '+25', '25.1234567', '0x19', '25 50', 'NaN', '٢٥']) expect(codes({ amount })).toEqual(['amount:AMOUNT_FORM']);
  });
});

describe('checkDraft: expiry', () => {
  it('takes both ends of the range, in whole seconds, and refuses one second beyond', () => {
    for (const now of [NOW, NOW + 999]) {
      expect(codes({ expiry: S + LIMITS.minExpirySeconds }, now)).toEqual([]);
      expect(codes({ expiry: S + LIMITS.maxExpirySeconds }, now)).toEqual([]);
      expect(codes({ expiry: S + LIMITS.minExpirySeconds - 1 }, now)).toEqual(['expiry:EXPIRY_SHORT']);
      expect(codes({ expiry: S + LIMITS.maxExpirySeconds + 1 }, now)).toEqual(['expiry:EXPIRY_LONG']);
    }
  });
  it('refuses what is no whole number of seconds', () => {
    for (const expiry of [Number.NaN, S + 7200.5, Number.POSITIVE_INFINITY]) expect(codes({ expiry })).toEqual(['expiry:EXPIRY_FORM']);
  });
});

describe('checkDraft: reference', () => {
  it('turns every space character into one normal space, joins runs and cuts the ends', () => {
    const d = check({ reference: '\u3000 Hóa\u00a0\u202fđơn  \u2003 7 ' });
    expect(d.reference).toBe('Hóa đơn 7');
    expect(d.terms?.reference).toBe('Hóa đơn 7');
  });
  it('keeps combining marks as typed', () => {
    const typed = 'Tiền thuê nhà tháng Một'.normalize('NFD');
    expect(typed).not.toBe(typed.normalize('NFC'));
    expect(check({ reference: typed }).terms?.reference).toBe(typed);
  });
  it('names a hidden character by its code point, a line break and a mark at an end too', () => {
    const hidden = { 'a\u200bb': 'U+200B', 'a\n': 'U+000A', '\tb': 'U+0009', '\ufeffa': 'U+FEFF', '\u2764\ufe0f': 'U+FE0F', 'a\ud800': 'U+D800' };
    for (const [reference, codePoint] of Object.entries(hidden)) {
      expect(codes({ reference })).toEqual(['reference:REFERENCE_HIDDEN']);
      expect(check({ reference }).problems[0]?.text).toContain(codePoint);
    }
  });
  it('counts bytes, not characters, and after the spaces were joined', () => {
    expect(codes({ reference: 'é'.repeat(70) })).toEqual([]);
    expect(codes({ reference: `${'a'.repeat(140)}   ` })).toEqual([]);
    const long = check({ reference: `${'é'.repeat(70)}a` });
    expect(long.problems.map((p) => p.code)).toEqual(['REFERENCE_LONG']);
    expect(long.problems[0]?.text).toContain('141 bytes');
  });
  it('T5 a reference with the mark of a simulation is refused over real ports, however it is spaced', () => {
    for (const reference of ['[simulation] Invoice 7', ' [simulation] ', '\u3000[simulation]\u00a0x', '[simulation]x']) expect(codes({ reference })).toEqual(['reference:REFERENCE_SIMULATION']);
    expect(codes({ reference: 'Invoice [simulation] 7' })).toEqual([]);
  });
  it('T5 over simulated ports the mark stands in front, once, and counts towards the bytes', () => {
    const simulated = (reference: string) => checkDraft(draft({ reference }), { now: NOW, deployment: DEPLOYMENT, simulated: true });
    expect(simulated('  Invoice  7').terms?.reference).toBe(`${SIMULATION_PREFIX}Invoice 7`);
    expect(simulated(`${SIMULATION_PREFIX}Invoice 7`).reference).toBe(`${SIMULATION_PREFIX}Invoice 7`);
    expect(simulated('').terms?.reference).toBe('[simulation]');
    expect(simulated('a'.repeat(140 - SIMULATION_PREFIX.length)).problems).toEqual([]);
    expect(simulated('a'.repeat(141 - SIMULATION_PREFIX.length)).problems.map((p) => p.code)).toEqual(['REFERENCE_LONG']);
  });
  it('may be empty', () => expect(check({ reference: '  ' }).terms?.reference).toBe(''));
});

it('checkDraft returns every problem with its field, and the reference all the same', () => {
  const d = check({ payee: 'x', amount: '1,5', expiry: 0, reference: ' a \u200b' });
  expect(d.problems.map((p) => p.field)).toEqual(['payee', 'amount', 'expiry', 'reference']);
  expect(d.terms).toBeNull();
  expect(d.reference).toBe('a \u200b');
});

describe('createRequest', () => {
  function setup() {
    const chain = fakeChain();
    const added: RequestFacts[] = [];
    const ports = { simulated: false, bnb: chain.bnb, clock: testClock(NOW), page: { ...fakePage().page }, salt: () => hashOf(99) };
    const book = { kept: true, add: (f: RequestFacts) => (added.push(f), book.kept) };
    return { chain, added, ports, book, create: (over: Partial<Draft> = {}) => createRequest(draft(over), { deployment: DEPLOYMENT, ports, book }) };
  }
  const refusal = (r: Awaited<ReturnType<typeof createRequest>>) => ('refused' in r ? r.refused.code : r);

  it('makes a link that decodes to the terms and puts it into the book', async () => {
    const s = setup();
    const r = await s.create({ reference: ' Invoice   7 ' });
    if (!('facts' in r)) throw new Error('no request');
    expect(r.kept).toBe(true);
    expect(r.facts.payLink.startsWith(`${ORIGIN}/pay#v1.`)).toBe(true);
    expect(decodePayLink(r.facts.payLink, DEPLOYMENT)).toEqual({ chainId: 56, token: USDT_BNB, payee: PAYEE, amount: usdt('25.5'), expiry: BigInt(S + 86_400), reference: 'Invoice 7', salt: hashOf(99) });
    expect(s.added).toEqual([r.facts]);
  });
  it('T5 over simulated ports the mark is part of the terms and of the address', async () => {
    const s = setup();
    const real = await s.create();
    s.ports.simulated = true;
    const r = await s.create();
    if (!('facts' in r) || !('facts' in real)) throw new Error('no request');
    expect(decodePayLink(r.facts.payLink, DEPLOYMENT).reference).toBe('[simulation] Invoice 7');
    expect(r.facts.invoiceAddress).not.toBe(real.facts.invoiceAddress);
  });
  it('is valid when the book could not keep it, and says so', async () => {
    const s = setup();
    s.book.kept = false;
    expect(await s.create()).toMatchObject({ kept: false, facts: { terms: { payee: PAYEE } } });
  });
  it('checks the draft again and asks nobody when it has a problem', async () => {
    const s = setup();
    s.chain.fault.down = 'must not be asked';
    expect(await s.create({ amount: '1' })).toMatchObject({ problems: [{ code: 'AMOUNT_SMALL' }] });
  });
  it('refuses without the factory, for a flagged payee, on another chain and when a read fails', async () => {
    const s = setup();
    s.chain.fault.noCode = true;
    expect(refusal(await s.create())).toBe('NO_FACTORY');
    s.chain.fault.noCode = false;
    s.chain.flagged.add(PAYEE);
    expect(refusal(await s.create())).toBe('PAYEE_FLAGGED');
    s.chain.flagged.clear();
    s.chain.fault.chainId = 97;
    expect(refusal(await s.create())).toBe('CHAIN_UNREAD');
    s.chain.fault.down = 'rpc down\u202e';
    const r = await s.create();
    expect(refusal(r)).toBe('CHAIN_UNREAD');
    expect(JSON.stringify(r)).not.toContain('\u202e');
    expect(s.added).toEqual([]);
  });
  it('T1: a salt or an origin that makes no link ends as a note', async () => {
    const s = setup();
    s.ports.page.origin = 'http://pay.example';
    expect(refusal(await s.create())).toBe('LINK_FAILED');
    s.ports.page.origin = ORIGIN;
    s.ports.salt = () => '0x12';
    expect(refusal(await s.create())).toBe('LINK_FAILED');
    s.ports.salt = () => {
      throw new Error('no random numbers');
    };
    expect(refusal(await s.create())).toBe('LINK_FAILED');
    expect(s.added).toEqual([]);
  });
});
