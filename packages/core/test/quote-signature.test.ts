// The signature of the route on a quote, the time a real quote must carry, and a status record against an attempt.
// Every answer here is SYNTHETIC and signed with a key made for this run: no answer of the route is stored. That the
// pinned key fits the real route is asked by scripts/probe-quote-signature.mjs.
import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { base58 } from '@scure/base';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ROUTE_QUOTE_KEYS, checkQuoteSignature, checkRecordSignature, compareRouteRecord, QuoteValidationError, RouteError, validateQuoteResponse, type QuoteRequest } from '../src/index.js';
import { DEPOSIT, PIN, SYN_AMOUNT_IN, SYN_NOW, SYN_TERMS, syntheticAddress } from './helpers.js';

const fixture = JSON.parse(readFileSync(fileURLToPath(new URL('./fixtures/route-quote-synthetic.json', import.meta.url)), 'utf8')) as { request: QuoteRequest; response: any };

const newKey = (): { key: KeyObject; name: string } => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return { key: privateKey, name: `ed25519:${base58.encode(new Uint8Array(publicKey.export({ format: 'der', type: 'spki' })).slice(-32))}` };
};
const OURS = newKey();
const KEYS = [OURS.name];
const signText = (text: string, key = OURS.key): string => {
  const message = base58.encode(new Uint8Array(createHash('sha256').update(text).digest()));
  return `ed25519:${base58.encode(new Uint8Array(sign(null, Buffer.from(message), key)))}`;
};

// Written out by hand from the field list of the SDK, not made by the code under test: the message format is fixed here.
const REAL_TEXT =
  '{"amount":"25000000000000000000","amountIn":"4321005","amountInFormatted":"0.04321005","amountInUsd":"25.300000000000","amountOut":"25000000000000000000",' +
  '"amountOutFormatted":"25.0","amountOutUsd":"24.980000000000","deadline":"2026-12-04T14:00:00.000Z","depositAddress":"t1LFZPC9XRNnLjsSnGaW56SNdf4iGzhi4wr",' +
  '"depositType":"ORIGIN_CHAIN","destinationAsset":"nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near","dry":false,"minAmountIn":"4277794",' +
  '"minAmountOut":"25000000000000000000","originAsset":"nep141:zec.omft.near","recipient":"0x1621309Aa0aD528c8Dc6adc276D263c4936B968C","recipientType":"DESTINATION_CHAIN",' +
  '"refundFee":"10000","refundTo":"t1fBqc2VTwVFRhdaEEcHwYHomNedvDsCDtV","refundType":"ORIGIN_CHAIN","slippageTolerance":100,"swapType":"EXACT_OUTPUT","timeEstimate":300,' +
  '"timeWhenInactive":"2026-12-04T14:00:00.000Z","timestamp":"2026-12-01T12:00:00.000Z","withdrawFee":"12500000000000000"}';
/** The dry form: no field that belongs to a deposit, and the deadline is the one of the request. */
const DRY_TEXT = REAL_TEXT.replace('"deadline":"2026-12-04T', '"deadline":"2026-12-01T')
  .replace('"dry":false', '"dry":true')
  .replace(/"(depositAddress|refundFee|timeWhenInactive|withdrawFee)":"[^"]*",?/g, '')
  .replace('"timeEstimate":300,', '')
  .replace(',}', '}');

const real = (): any => ({ ...structuredClone(fixture.response), signature: signText(REAL_TEXT) });
const dry = (): any => {
  const r = { ...structuredClone(fixture.response), signature: signText(DRY_TEXT) };
  r.quoteRequest.dry = true;
  for (const k of ['depositAddress', 'deadline', 'timeWhenInactive']) delete r.quote[k];
  return r;
};
const check = (r: unknown, keys: readonly string[] = KEYS) => checkQuoteSignature(r, keys);
const codesOf = (response: unknown, request: QuoteRequest = fixture.request): string[] => {
  try {
    validateQuoteResponse(request, response, { terms: SYN_TERMS, ...PIN, now: SYN_NOW, indicativeAmountIn: SYN_AMOUNT_IN });
    return [];
  } catch (e) {
    if (e instanceof QuoteValidationError) return e.problems.map((p) => p.code);
    throw e;
  }
};
afterEach(() => vi.unstubAllGlobals());

describe('checkQuoteSignature', () => {
  it('a real quote and a dry one that the route signed are valid', async () => {
    expect(await check(real())).toBe('valid');
    expect(await check(dry())).toBe('valid');
    expect(codesOf(real())).toEqual([]);
  });

  it('payer-F1: a swapped deposit address passes every other rule, and the signature finds it', async () => {
    const r = real();
    r.quote.depositAddress = syntheticAddress('synthetic: the address of somebody else');
    expect(codesOf(r)).toEqual([]);
    expect(await check(r)).toBe('invalid');
  });

  it('a change of any signed field makes it invalid, a removed one too', async () => {
    for (const make of [real, dry]) {
      const text = make === real ? REAL_TEXT : DRY_TEXT;
      const signed = Object.keys(JSON.parse(text));
      for (const [part, keys] of [['quote', Object.keys(make().quote)], ['quoteRequest', Object.keys(make().quoteRequest)]] as const) {
        // In a real quote the name "deadline" belongs to the quote, in a dry one to the request.
        for (const k of keys.filter((x) => signed.includes(x) && !(part === 'quoteRequest' && (x === 'dry' || (x === 'deadline' && make === real))))) {
          const changed = make();
          changed[part][k] = typeof changed[part][k] === 'number' ? changed[part][k] + 1 : `${changed[part][k]}0`;
          expect(await check(changed), `${part}.${k} changed`).toBe('invalid');
          const removed = make();
          delete removed[part][k];
          expect(await check(removed), `${part}.${k} removed`).toBe('invalid');
        }
      }
      expect(await check({ ...make(), timestamp: '2026-12-01T12:00:00.001Z' })).toBe('invalid');
      const other = make();
      other.quoteRequest.dry = !other.quoteRequest.dry;
      expect(await check(other)).toBe('invalid');
    }
  });

  it('optional fields count when they say something, and only then', async () => {
    for (const k of ['quoteWaitingTimeMs', 'referral', 'virtualChainRecipient', 'virtualChainRefundRecipient', 'customRecipientMsg']) {
      for (const nothing of [undefined, null, '', 0]) {
        const r = real();
        r.quoteRequest[k] = nothing;
        expect(await check(r), `${k} ${String(nothing)}`).toBe('valid');
      }
      const r = real();
      r.quoteRequest[k] = 'x';
      expect(await check(r), k).toBe('invalid');
      r.signature = signText(JSON.stringify(Object.fromEntries(Object.entries({ ...JSON.parse(REAL_TEXT), [k]: 'x' }).sort(([a], [b]) => (a < b ? -1 : 1)))));
      expect(await check(r), `${k} signed`).toBe('valid');
    }
    const memo = real();
    memo.quote.depositMemo = null;
    expect(await check(memo)).toBe('valid');
    memo.quote.depositMemo = '7';
    expect(await check(memo)).toBe('invalid');
  });

  it('a real quote without a deadline of its own: the deadline of the request does not take its place', async () => {
    const r = real();
    delete r.quote.deadline;
    r.signature = signText(REAL_TEXT.replace('"deadline":"2026-12-04T14:00:00.000Z",', ''));
    expect(await check(r)).toBe('valid');
  });

  it('null in a field that is always signed is signed as null', async () => {
    const r = real();
    r.quote.amountInUsd = null;
    r.signature = signText(REAL_TEXT.replace('"amountInUsd":"25.300000000000"', '"amountInUsd":null'));
    expect(await check(r)).toBe('valid');
  });

  it('what the signature does not cover is refused by the validation', async () => {
    const cases: Array<[string, (r: any) => void]> = [
      ['DEPOSIT_MODE', (r) => (r.quoteRequest.depositMode = 'MEMO')],
      ['DEPOSIT_MODE', (r) => delete r.quoteRequest.depositMode],
      ['APP_FEES', (r) => (r.quoteRequest.appFees = [{ recipient: 'x.near', fee: 100 }])],
      ['CONFIDENTIALITY', (r) => (r.quoteRequest.confidentiality = 'private')],
      ['DEADLINE', (r) => (r.quoteRequest.deadline = '2026-12-01T14:00:01.000Z')],
      // Empty values are not in the signed text either.
      ['DEPOSIT_MEMO', (r) => (r.quote.depositMemo = '')],
      ['VIRTUAL_CHAIN_RECIPIENT', (r) => (r.quoteRequest.virtualChainRecipient = '')],
      ['VIRTUAL_CHAIN_REFUND_RECIPIENT', (r) => (r.quoteRequest.virtualChainRefundRecipient = 0)],
      ['CUSTOM_RECIPIENT_MSG', (r) => (r.quoteRequest.customRecipientMsg = false)],
    ];
    for (const [code, change] of cases) {
      const r = real();
      change(r);
      expect(await check(r), code).toBe('valid');
      expect(codesOf(r), code).toEqual([code]);
    }
  });

  it('a signed DRY quote with a deposit address put in: valid as a signature, refused as a real quote and as a record', async () => {
    const r = dry();
    r.quote.depositAddress = DEPOSIT;
    r.quote.deadline = '2026-12-04T14:00:00.000Z';
    expect(await check(r)).toBe('valid');
    expect(codesOf(r)).toContain('DRY');
    expect(codesOf(r, { ...fixture.request, dry: true })).toEqual(['DRY_DEPOSIT_ADDRESS']);
    expect(compareRouteRecord({ status: 'SUCCESS', swapDetails: {}, quoteResponse: r }, { depositAddress: DEPOSIT, recipient: fixture.request.recipient, amount: SYN_TERMS.amount })).toBe('differs');
  });

  it('keys: any of the list will do, another key will not, and a list without a usable key is a mistake of the caller', async () => {
    const other = newKey();
    expect(await check(real(), [other.name, OURS.name])).toBe('valid');
    expect(await check(real(), [OURS.name.slice('ed25519:'.length)])).toBe('valid');
    expect(await check(real(), [other.name])).toBe('invalid');
    expect(await check(real(), ROUTE_QUOTE_KEYS)).toBe('invalid');
    expect(await check({ ...real(), signature: signText(REAL_TEXT, other.key) })).toBe('invalid');
    for (const bad of [[], [''], ['ed25519:0'], [OURS.name.slice(0, -4)], [OURS.name, 'secp256k1:abc'], [null as never], null as never]) {
      await expect(checkQuoteSignature(real(), bad), String(bad)).rejects.toThrow(RouteError);
    }
  });

  it('the pinned key is the one the route publishes', () => {
    expect(ROUTE_QUOTE_KEYS).toEqual(['ed25519:reYaWhvwu8Jzo3WUM3zhn6VrhuMEF4eADL17qtRVifc']);
    expect(Object.isFrozen(ROUTE_QUOTE_KEYS)).toBe(true);
  });

  it('missing: the answer carries no signature', async () => {
    for (const none of [undefined, null, '']) expect(await check({ ...real(), signature: none })).toBe('missing');
  });

  it('malformed: nothing is guessed', async () => {
    for (const x of [undefined, null, 'x', 7, [], {}, { quote: {} }, { quote: null, quoteRequest: {} }, { quote: [], quoteRequest: {} }]) expect(await check(x), JSON.stringify(x)).toBe('malformed');
    const good = real().signature as string;
    for (const s of [7, {}, 'simulated', 'ed25519:', good.slice(0, -5), `${good}1`, ` ${good}`, good.replace('ed25519:', 'secp256k1:'), `ed25519:${'z'.repeat(100_000)}`]) {
      expect(await check({ ...real(), signature: s }), String(s).slice(0, 30)).toBe('malformed');
    }
    for (const t of [undefined, null, 7, {}]) expect(await check({ ...real(), timestamp: t }), String(t)).toBe('malformed');
    for (const d of [undefined, null, 'true', 1]) {
      const r = real();
      r.quoteRequest.dry = d;
      expect(await check(r), String(d)).toBe('malformed');
    }
    // 1e999 in a JSON text is read as Infinity and would be written as null.
    for (const v of [{}, ['4321005'], JSON.parse('1e999')]) {
      const r = real();
      r.quote.amountIn = v;
      expect(await check(r)).toBe('malformed');
    }
  });

  it('unsupported, never valid: a platform without Ed25519 or without WebCrypto', async () => {
    const { subtle } = globalThis.crypto;
    const without = (over: object): object => ({ subtle: { digest: subtle.digest.bind(subtle), importKey: subtle.importKey.bind(subtle), verify: subtle.verify.bind(subtle), ...over } });
    vi.stubGlobal('crypto', without({}));
    expect(await check(real())).toBe('valid');
    const no = async (): Promise<never> => {
      throw new DOMException('Unrecognized name.', 'NotSupportedError');
    };
    for (const platform of [undefined, {}, without({ importKey: no }), without({ verify: no }), without({ digest: no })]) {
      vi.stubGlobal('crypto', platform);
      expect(await check(real())).toBe('unsupported');
    }
  });
});

describe('payer-F6: the time of a real quote', () => {
  it('a real quote without a readable timestamp is refused', () => {
    for (const t of [undefined, null, '', 'now', 7, '2026-12-01', '2026-12-01T12:00:00']) expect(codesOf({ ...real(), timestamp: t }), String(t)).toEqual(['TIMESTAMP']);
    expect(codesOf({ ...real(), timestamp: '2026-12-01T12:00:00+00:00' })).toEqual([]);
  });
  it('a dry one stays as it is', () => {
    const r = dry();
    delete r.timestamp;
    expect(codesOf(r, { ...fixture.request, dry: true })).toEqual([]);
  });
});

describe('payer-F5: compareRouteRecord', () => {
  const attempt = { depositAddress: DEPOSIT, recipient: fixture.request.recipient, amount: SYN_TERMS.amount, refundTo: fixture.request.refundTo };
  const record = (change: (q: any) => void = () => {}): any => {
    const quoteResponse = structuredClone(fixture.response);
    change(quoteResponse);
    return { status: 'PROCESSING', swapDetails: {}, quoteResponse };
  };
  it('fits: the same payment; the recipient without case, the refund address only when it is known', () => {
    expect(compareRouteRecord(record(), attempt)).toBe('fits');
    expect(compareRouteRecord(record((r) => (r.quoteRequest.recipient = r.quoteRequest.recipient.toLowerCase())), attempt)).toBe('fits');
    for (const refundTo of [undefined, null]) expect(compareRouteRecord(record((r) => (r.quoteRequest.refundTo = 'x')), { ...attempt, refundTo })).toBe('fits');
  });
  it('differs: each field changed or left out', () => {
    for (const [part, key] of [['quote', 'depositAddress'], ['quoteRequest', 'recipient'], ['quoteRequest', 'amount'], ['quoteRequest', 'refundTo']] as const) {
      for (const v of ['1', undefined, null, 7, {}]) expect(compareRouteRecord(record((r) => (r[part][key] = v)), attempt), `${key} ${String(v)}`).toBe('differs');
    }
    // Case counts in a Zcash address.
    expect(compareRouteRecord(record((r) => (r.quote.depositAddress = DEPOSIT.toLowerCase())), attempt)).toBe('differs');
  });
  it('silent: the record carries no quote', () => {
    for (const q of [undefined, null, 'x', {}, { quoteRequest: {} }, { quote: {} }, { quote: [], quoteRequest: {} }]) {
      expect(compareRouteRecord({ status: 'PROCESSING', swapDetails: {}, quoteResponse: q as never }, attempt), JSON.stringify(q)).toBe('silent');
    }
  });
});

describe('checkRecordSignature: a record without the waiting time that the route has signed', () => {
  const withTime = (ms: number): string => REAL_TEXT.replace('"recipient":', `"quoteWaitingTimeMs":${ms},"recipient":`);
  const record = (ms: number, change: (r: any) => void = () => {}): any => {
    const r = { ...structuredClone(fixture.response), signature: signText(withTime(ms)) };
    delete r.quoteRequest.quoteWaitingTimeMs; // the fixture has a 0 there, a real record nothing
    change(r);
    return r;
  };
  const inRecord = (r: unknown) => checkRecordSignature(r, KEYS);

  it('is valid for the times that wallets send, and an answer to a request of our own is not read that way', async () => {
    for (const ms of [3000, 1000, 10000]) {
      expect(await inRecord(record(ms)), String(ms)).toBe('valid');
      expect(await check(record(ms)), String(ms)).toBe('invalid');
    }
    expect(await inRecord(real())).toBe('valid');
  });

  it('a change of any other signed field stays invalid', async () => {
    const changes: Array<(r: any) => void> = [
      (r) => { r.quote.depositAddress = syntheticAddress('synthetic: the address of somebody else'); },
      (r) => { r.quoteRequest.recipient = '0x000000000000000000000000000000000000dEaD'; },
      (r) => { r.quoteRequest.refundTo = syntheticAddress('synthetic: another refund address'); },
      (r) => { r.quoteRequest.amount = '1'; },
      (r) => { r.quote.amountOut = '1'; },
      (r) => { r.quote.amountIn = '1'; },
      (r) => { r.timestamp = '2026-12-01T12:00:01.000Z'; },
    ];
    for (const c of changes) expect(await inRecord(record(3000, c)), c.toString()).toBe('invalid');
  });

  it('a time that the record names is taken at its word, and one that nobody sends stays unknown', async () => {
    expect(await inRecord(record(3000, (r) => { r.quoteRequest.quoteWaitingTimeMs = 3000; }))).toBe('valid');
    expect(await inRecord(record(3000, (r) => { r.quoteRequest.quoteWaitingTimeMs = 2000; }))).toBe('invalid');
    expect(await inRecord(record(3000, (r) => { r.quoteRequest.quoteWaitingTimeMs = 0; }))).toBe('invalid');
    expect(await inRecord(record(3210))).toBe('invalid');
  });

  it('without a signature, or with one of somebody else, nothing is put in its place', async () => {
    expect(await inRecord(record(3000, (r) => { delete r.signature; }))).toBe('missing');
    expect(await inRecord(record(3000, (r) => { r.signature = 'simulated'; }))).toBe('malformed');
    expect(await inRecord({ ...record(3000), signature: signText(withTime(3000), newKey().key) })).toBe('invalid');
    expect(await inRecord(null)).toBe('malformed');
  });
});
