// Review 5, findings. EACH TEST HERE FAILS WHILE THE DEFECT IT DESCRIBES EXISTS, and passes once it is fixed.
// Both are of severity P2 (hardening and wording): no verdict is wrong because of them.
// The answers are SIMULATED; R5-F1 uses the shape that the live Blockchair service returned on 2026-12-22 for a real
// coinbase transaction (seen through ./r5-live.test.ts, one request). No network here.
import { describe, expect, it } from 'vitest';
import { verifyReceipt, type VerifyResult } from '../../src/verify.js';
import { blockchairSource } from '../../src/zcash/sources.js';
import { DEPOSIT, DEST, TERMS, TXID, actualOf, blockchairBody, honestFacts, honestWorld, jsonFetch, line, routeBody, sourcesOf, verifyWorld, zecblockBody } from '../review4/sim.js';

describe('R5-F1 (P2, R4-F5): a real Blockchair coinbase answer is refused instead of counted as one transparent input', () => {
  // SPEC section 7: "a coinbase transaction counts as one transparent input, as in the byte parser".
  // The library counts one input only for `is_coinbase: true` with `input_count: 0`. The live service answers a
  // coinbase with `is_coinbase: true`, `input_count: 1` and an EMPTY `inputs` list (the coinbase input is no spent
  // output). The cross-check "input_count equals the inputs listed" then refuses every real coinbase answer.
  // The outcome stays on the safe side (the source "could not answer"; nothing reads as shielded), so this is P2.
  const realShape = (b: any): void => {
    const e = b.data[TXID];
    e.transaction.is_coinbase = true;
    e.transaction.input_count = 1;
    e.inputs = [];
  };
  it('the source reads the answer and reports one transparent input', async () => {
    const b = blockchairBody(TXID, honestFacts());
    realShape(b);
    const got = await blockchairSource(jsonFetch(b)).getTx(TXID).then((i) => i, (e) => `refused: ${(e as Error).message}`);
    expect(got).toMatchObject({ txid: TXID, transparentInputs: 1 });
  });
  it('with ZecBlock reading the same coinbase from its bytes, the two sources agree (no SINGLE_ZCASH_SOURCE)', async () => {
    const w = honestWorld();
    w.zecblock.body = zecblockBody(TXID, { ...honestFacts(), transparentInputs: 1 });
    realShape(w.blockchair.body);
    const r = await verifyWorld(w);
    expect(line(r)).toBe('PAID_FROM_TRANSPARENT [terms:pass route:pass zcash-a:fail zcash-b:fail bnb-transfer:pass settlement:pass] {FUNDED_FROM_TRANSPARENT}');
  });
});

describe('R5-F2 (P2, R4-F2): a text chosen by the route reaches the text of a check and the reason of the verdict', () => {
  // The review asked: "no problem text carries a value chosen by the route". For an entry that is no object with a text
  // hash this holds (./r5-hash-lists.test.ts). For a destination entry whose hash IS a text, but no transaction hash,
  // the text itself is printed: cut to 90 characters, with JSON escapes only. Markup and direction-control characters
  // go through as they are, into `checks[bnb-transfer].actual` and into `verdict.reason`.
  // SPEC section 7 says of such an entry that it "is named" in the check, and review 4 pinned the cut display
  // (test/review4/r4-attacks.test.ts, "a hostile entry is shown cut to 90 characters and escaped, never whole"), so
  // closing this needs a decision on the reading. Suggested: name the position and the kind ("entry 2: a text of 437
  // characters that is not a transaction hash"), as readRouteHashes does.
  const MARK = 'R5-MARK-4d8b1c';
  const dump = (r: VerifyResult): string => JSON.stringify(r, (_k, v) => (typeof v === 'bigint' ? v.toString() : v));
  const verify = (dest: unknown[]): Promise<VerifyResult> => {
    const w = honestWorld();
    w.route.body = routeBody({ dest });
    return verifyReceipt({ terms: TERMS, depositAddress: DEPOSIT, zcashTxid: TXID }, sourcesOf(w));
  };
  it('a destination hash that is a text but no transaction hash is named by position and kind; its text is nowhere in the result', async () => {
    const r = await verify([{ hash: DEST }, { hash: `<b>${MARK}</b> paid in full` }]);
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
    expect(actualOf(r, 'bnb-transfer')).toMatch(/entry 2: /);
    expect(dump(r)).not.toContain(MARK);
  });
  it('a direction-control character (U+202E) chosen by the route is not printed', async () => {
    const r = await verify([{ hash: `\u202E${'0'.repeat(20)}` }]);
    expect(r.verdict.code).toBe('NOT_VERIFIABLE');
    expect(dump(r)).not.toMatch(/\u202E/);
    expect(`${actualOf(r, 'bnb-transfer')} ${r.verdict.reason}`).not.toMatch(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/);
  });
});
