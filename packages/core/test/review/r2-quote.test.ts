// R2 review, check 1: can a tampered quote response pass validateQuoteResponse? Based on the SYNTHETIC quote fixture.
// Updated for SPEC draft 2: the tests that pinned "CURRENT BEHAVIOUR (P2 ...)" now state the rule that replaced it,
// and the context carries the current time (two hours before the synthetic request deadline).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { sha256 } from '@noble/hashes/sha2.js';
import { base58 } from '@scure/base';
import { describe, expect, it } from 'vitest';
import { checkQuoteAgainstAddress as validateQuoteResponse, type QuoteRulesContext as QuoteContext } from '../../src/route.js';
import { QuoteValidationError, type QuoteProblem, type QuoteRequest } from '../../src/route.js';
import { isMainnetTransparentAddress } from '../../src/zcash/address.js';
import { DEPOSIT, sampleTerms, SYN_AMOUNT_IN, SYN_INVOICE, SYN_NOW, SYN_TERMS } from '../helpers.js';

const fx = JSON.parse(readFileSync(fileURLToPath(new URL('../fixtures/route-quote-synthetic.json', import.meta.url)), 'utf8')) as { request: QuoteRequest; response: any };
const INVOICE = SYN_INVOICE;
const terms = SYN_TERMS;
const ctx: QuoteContext = { terms, invoiceAddress: INVOICE, now: SYN_NOW, indicativeAmountIn: SYN_AMOUNT_IN };
const codes = (res: unknown, req: QuoteRequest = fx.request, c: QuoteContext = ctx): QuoteProblem['code'][] => {
  try {
    validateQuoteResponse(req, res, c);
    return [];
  } catch (e) {
    if (e instanceof QuoteValidationError) return e.problems.map((p) => p.code);
    throw e;
  }
};
const mut = (f: (r: any) => void): QuoteProblem['code'][] => {
  const r = structuredClone(fx.response);
  f(r);
  return codes(r);
};
const b58check = (payload: number[]): string => {
  const p = Uint8Array.from(payload);
  const full = new Uint8Array(p.length + 4);
  full.set(p);
  full.set(sha256(sha256(p)).subarray(0, 4), p.length);
  return base58.encode(full);
};
const hash20 = Array.from({ length: 20 }, (_, i) => (i * 37 + 11) & 255);

describe('R2 quote: the untouched synthetic response passes', () => {
  it('baseline', () => expect(codes(fx.response)).toEqual([]));
});

describe('R2 quote: tampered recipient, asset, amount', () => {
  it('another recipient, in any spelling', () => {
    for (const v of ['0x1111111111111111111111111111111111111111', `${INVOICE}00`, INVOICE.slice(0, 40), ` ${INVOICE}`, `${INVOICE}\n`, INVOICE.slice(2), '', null, 123, [INVOICE], { toLowerCase: 'x' }]) {
      expect(mut((r) => (r.quoteRequest.recipient = v)), JSON.stringify(v)).toContain('RECIPIENT');
    }
    // letters that lowercase into ASCII: KELVIN SIGN folds to "k", which is not a hex digit, so no address can be forged this way
    expect(mut((r) => (r.quoteRequest.recipient = INVOICE.replace('d', 'K')))).toContain('RECIPIENT');
  });
  it('the same recipient in another hex case is the same account and is accepted', () => {
    expect(mut((r) => (r.quoteRequest.recipient = INVOICE.toLowerCase()))).toEqual([]);
    expect(mut((r) => (r.quoteRequest.recipient = `0x${INVOICE.slice(2).toUpperCase()}`))).toEqual([]);
  });
  it('another destination asset, including case and whitespace variants', () => {
    const a = fx.response.quoteRequest.destinationAsset as string;
    for (const v of ['nep141:bnb.omdep.near', a.toUpperCase(), `${a} `, a.replace('nep141:', ''), '', null, undefined]) {
      expect(mut((r) => (r.quoteRequest.destinationAsset = v)), JSON.stringify(v)).toContain('DESTINATION_ASSET');
    }
  });
  it('another amount; numeric tricks are not read as numbers', () => {
    for (const v of ['24999999999999999999', '25000000000000000001', '25e18', '25E18', '+25000000000000000000', '25000000000000000000.0', '025000000000000000000', ' 25000000000000000000', '25000000000000000000\n', '0x15af1d78b58c40000', '25_000_000_000_000_000_000', 25000000000000000000, 25e18, null, undefined, ['25000000000000000000']]) {
      expect(mut((r) => (r.quoteRequest.amount = v)), JSON.stringify(v)).toContain('AMOUNT');
    }
  });
  it('amountOut and minAmountOut below the terms, or not plain integers', () => {
    for (const v of ['24999999999999999999', '25e18', '+25000000000000000000', '25000000000000000000.0', ' 25000000000000000000', '25000000000000000000\n', '0x15af1d78b58c40000', '-1', '', 25e18, null, undefined]) {
      expect(mut((r) => (r.quote.amountOut = v)), JSON.stringify(v)).toContain('AMOUNT_OUT_TOO_LOW');
    }
    for (const v of ['24999999999999999999', '25e18', '+25000000000000000000', '', 25e18, null]) {
      expect(mut((r) => (r.quote.minAmountOut = v)), JSON.stringify(v)).toContain('AMOUNT_OUT_TOO_LOW');
    }
  });
  it('amountIn and amountInFormatted that are not plain decimals or do not agree', () => {
    for (const v of ['0', '00', '+4321005', '-4321005', '4.321005e6', '4321005.0', ' 4321005', '4321005\n', '0x41eeed', '', 4321005, null, undefined]) {
      expect(mut((r) => (r.quote.amountIn = v)), JSON.stringify(v)).toContain('AMOUNT_IN');
    }
    for (const v of ['4.321005e-2', '4321005e-8', '+0.04321005', '-0.04321005', ' 0.04321005', '0.04321005 ', '0,04321005', '0.04321006', '0.0432100', '4.32100500', '4321005', '', '.', '0.04321005 ZEC', 0.04321005, null, undefined]) {
      expect(mut((r) => (r.quote.amountInFormatted = v)), JSON.stringify(v)).toContain('AMOUNT_IN');
    }
  });
});

describe('R2 quote: tampered deposit address', () => {
  const testnetP2pkh = b58check([0x1d, 0x25, ...hash20]);
  const testnetP2sh = b58check([0x1c, 0xba, ...hash20]);
  const mainnet21 = b58check([0x1c, 0xb8, ...hash20, 0x00]); // right prefix bytes, wrong length
  const btc = b58check([0x00, ...hash20]);
  it('the generated test addresses are what they claim to be', () => {
    expect(testnetP2pkh.startsWith('tm')).toBe(true);
    expect(testnetP2sh.startsWith('t2')).toBe(true);
    expect(isMainnetTransparentAddress(b58check([0x1c, 0xb8, ...hash20]))).toBe(true);
    expect(isMainnetTransparentAddress(b58check([0x1c, 0xbd, ...hash20]))).toBe(true);
  });
  it('testnet, shielded, unified, other chains, wrong length, wrong case, padded: all rejected', () => {
    const bad: unknown[] = [
      testnetP2pkh, testnetP2sh, mainnet21, btc,
      'zs1z7rejlpsa98s2rrrfkwmaxu53e4ue0ulcrw0h4x5g8jl04tak0d3mm47vdtahatqrlkngh9slya',
      'u1l8xunezsvhq8fgzfl7404m450nwnd76zshscn6nfys7vyz2ywyh4cc5daaq0c7q2su5lqfh23sp7fkf3kt27ve5948mzpfdvckzaect2jtte308mkwlycj2u0eac077wu70vqcetkxf',
      '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', 'bnb1grpf0955h0ykzq3ar5nmum7y6gdfl6lxfn46h2',
      DEPOSIT.toLowerCase(), DEPOSIT.toUpperCase(), ` ${DEPOSIT}`, `${DEPOSIT} `, `${DEPOSIT}\n`, `${DEPOSIT}​`, `zcash:${DEPOSIT}`, `${DEPOSIT}?memo=x`,
      `${DEPOSIT.slice(0, -1)}${DEPOSIT.endsWith('3') ? '4' : '3'}`, DEPOSIT.slice(0, -1), 't1', '', 0, {}, [DEPOSIT],
    ];
    for (const v of bad) expect(mut((r) => (r.quote.depositAddress = v)), JSON.stringify(v)).toEqual(['DEPOSIT_ADDRESS']);
  });
  it('a real (non-dry) quote without a deposit address is rejected; null and undefined alike', () => {
    expect(mut((r) => delete r.quote.depositAddress)).toEqual(['DEPOSIT_ADDRESS']);
    expect(mut((r) => (r.quote.depositAddress = null))).toEqual(['DEPOSIT_ADDRESS']);
  });
  it('a dry request never yields a usable bad address', () => {
    const r = structuredClone(fx.response);
    r.quote.depositAddress = testnetP2pkh;
    r.quoteRequest.dry = true; // draft 3 (R3-F10): the echoed dry flag must equal the request, so the answer to a dry request says dry
    expect(codes(r, { ...fx.request, dry: true })).toEqual(['DEPOSIT_ADDRESS']);
  });
});

describe('R2 quote: missing fields', () => {
  it.each(['recipient', 'destinationAsset', 'amount', 'originAsset', 'swapType', 'recipientType', 'refundTo', 'deadline'])('quoteRequest.%s missing', (k) => {
    expect(mut((r) => delete r.quoteRequest[k]).length).toBeGreaterThan(0);
  });
  it.each(['amountIn', 'amountInFormatted', 'amountOut'])('quote.%s missing', (k) => {
    expect(mut((r) => delete r.quote[k]).length).toBeGreaterThan(0);
  });
  it('whole sections missing or of the wrong type', () => {
    for (const v of [null, undefined, 'x', 1, [], {}, { quote: {} }, { quoteRequest: {} }, { quote: null, quoteRequest: {} }, { quote: 'x', quoteRequest: {} }]) {
      expect(codes(v), JSON.stringify(v)).toEqual(['MALFORMED']);
    }
    expect(codes({ quote: [], quoteRequest: [] }).length).toBeGreaterThan(5);
  });
  it('the request the caller holds must itself name the invoice address', () => {
    expect(codes(fx.response, { ...fx.request, recipient: '0x1111111111111111111111111111111111111111' })).toContain('RECIPIENT');
  });
});

describe('R2 quote: the P2 hardening findings, now rules (SPEC section 6 step 5)', () => {
  it('echoed refundType, depositType, depositMode are compared with the request and a deposit memo is refused', () => {
    expect(mut((r) => (r.quoteRequest.refundType = 'INTENTS'))).toEqual(['REFUND_TYPE']);
    expect(mut((r) => (r.quoteRequest.depositType = 'INTENTS'))).toEqual(['DEPOSIT_TYPE']);
    expect(mut((r) => (r.quoteRequest.depositMode = 'MEMO'))).toEqual(['DEPOSIT_MODE']);
    expect(mut((r) => (r.quote.depositMemo = '12345'))).toEqual(['DEPOSIT_MEMO']);
  });
  it('with terms whose token has no route asset, the quote is refused whatever the response says', () => {
    const odd: QuoteContext = { ...ctx, terms: sampleTerms({ amount: SYN_TERMS.amount, token: '0x1111111111111111111111111111111111111111' }) };
    const r = structuredClone(fx.response);
    delete r.quoteRequest.destinationAsset;
    expect(codes(r, fx.request, odd)).toEqual(['TERMS', 'DESTINATION_ASSET', 'DESTINATION_ASSET']);
    // even when the caller allow-lists that token: there is no asset to compare with
    expect(codes(r, fx.request, { ...odd, allowedTokens: ['0x1111111111111111111111111111111111111111'] })).toEqual(['DESTINATION_ASSET', 'DESTINATION_ASSET']);
    expect(codes(fx.response, fx.request, odd)).toContain('DESTINATION_ASSET');
  });
  it('the quoted ZEC amount is bounded and the quote deadline is checked', () => {
    const r = structuredClone(fx.response);
    r.quote.amountIn = '2100000000000000'; // 21 million ZEC for 1 USDT
    r.quote.amountInFormatted = '21000000';
    r.quote.deadline = '2001-01-01T00:00:00.000Z';
    // against the indicative quote the payer saw, the amount is far above 110%
    expect(codes(r, fx.request, { ...ctx, indicativeAmountIn: SYN_AMOUNT_IN })).toEqual(['QUOTE_DEADLINE', 'AMOUNT_IN_TOO_HIGH']);
    // without an indicative amount only the supply bound applies: exactly 21 million ZEC is the last value it lets through.
    // Draft 3 (R3-F3): that is so for a dry request only; a real quote without the indicative amount is refused outright.
    const noIndicative: QuoteContext = { ...ctx, indicativeAmountIn: undefined };
    expect(codes(r, fx.request, noIndicative)).toEqual(['QUOTE_DEADLINE', 'INDICATIVE_MISSING']);
    const dryRequest = { ...fx.request, dry: true };
    r.quoteRequest.dry = true;
    // Draft 4 (R4-F3): an answer to a dry request carries no deposit address (one that does is refused with
    // DRY_DEPOSIT_ADDRESS), so the SIMULATED dry answer made from the non-dry one drops it.
    delete r.quote.depositAddress;
    expect(codes(r, dryRequest, noIndicative)).toEqual(['QUOTE_DEADLINE']);
    r.quote.amountIn = '2100000000000001';
    r.quote.amountInFormatted = '21000000.00000001';
    expect(codes(r, dryRequest, noIndicative)).toEqual(['QUOTE_DEADLINE', 'AMOUNT_IN_TOO_HIGH']);
  });
});
