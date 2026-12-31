// The words of a receipt against the truth of its scene (scenes.ts). SIMULATED: no network and no real transaction.
import { VERDICT_CODES, verifyReceipt, type CheckId, type VerdictCode, type VerdictFlag } from '@zecpay/core';
import { beforeAll, describe, expect, it } from 'vitest';
import { CHECK_TITLES, receiptWords } from '../../src/receipt/words.js';
import type { PublicFacts, ReceiptWords } from '../../src/types.js';
import { DEPLOYMENT, PAYEE, terms, usdt } from '../payee/world.js';
import { DEPOSIT, GOOD, QUOTED, REFUND, SHIELDED_REFUND, TXID, allScenes, play as staged, type Scene, type Staged } from './scenes.js';

const ORDER: CheckId[] = ['terms', 'route', 'zcash-a', 'zcash-b', 'bnb-transfer', 'settlement'];
/** The words with a common space in place of those at which no line breaks: how a test writes them. */
const plain = (words: ReceiptWords): ReceiptWords => JSON.parse(JSON.stringify(words).replaceAll('\u00a0', ' ')) as ReceiptWords;
async function play(scene: Scene, o?: Parameters<typeof staged>[1]): Promise<Staged & { raw: ReceiptWords }> {
  const s = await staged(scene, o);
  return { ...s, done: { ...s.done, words: plain(s.done.words) }, raw: s.done.words };
}
let all: Array<Staged & { raw: ReceiptWords; scene: Scene }> = [];
beforeAll(async () => {
  const scenes = [...allScenes()];
  for (let i = 0; i < scenes.length; i += 64) all.push(...(await Promise.all(scenes.slice(i, i + 64).map(async (scene) => ({ scene, ...(await play(scene)) })))));
});

const textsOf = (w: ReceiptWords): string[] => [w.headline, w.why?.text ?? '', ...w.also.map((a) => a.text), ...w.checks.flatMap((c) => [c.title, c.expected, c.found])];
const named = (scene: Scene): string => JSON.stringify(scene);

describe('every way a check can end', () => {
  it('covers every verdict', () => {
    expect(new Set(all.map((s) => s.done.result.verdict.code))).toEqual(new Set(VERDICT_CODES));
  });
  it('has the six checks in their order, with the words of the library beside its own', () => {
    for (const { scene, done } of all) {
      expect(done.words.checks.map((c) => c.id), named(scene)).toEqual(ORDER);
      expect(done.words.checks.map((c) => c.title), named(scene)).toEqual(ORDER.map((id) => CHECK_TITLES[id]));
      expect(done.words.checks.map((c) => [c.status, c.exact]), named(scene)).toEqual(done.result.checks.map((c) => [c.status, { expected: c.expected, actual: c.actual }]));
    }
  });
  it('speaks to a person: no base units, no unix time, no word of the contract, nothing missing', () => {
    for (const { scene, done } of all) {
      for (const text of textsOf(done.words)) expect(text, named(scene)).not.toMatch(/invoice|vault|sweep|zatoshi|\d{8,}|0x[0-9a-fA-F]{5,}|undefined|null|NaN|object|\s{2}|\.\.|^\s|\s$/i);
    }
  });
  it('keeps a number beside its unit and a day beside its month, where a line ends too', () => {
    for (const { scene, raw } of all) for (const text of textsOf(raw)) expect(text, named(scene)).not.toMatch(/\d (USDT|ZEC|UTC)\b|\d (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) /);
  });
  it('gives a phrase for what passed and full sentences for the rest', () => {
    for (const { scene, done } of all) for (const c of done.words.checks) expect(/\.$/.test(c.found), `${named(scene)} ${c.found}`).toBe(c.status !== 'pass');
  });
  it('says which check the verdict rests on, and never names one that passed', () => {
    for (const { scene, done } of all) {
      const { why, checks } = done.words;
      expect(why === null, named(scene)).toBe(done.result.verdict.code === 'PAID_ON_TIME_SHIELDED');
      const check = checks.find((c) => c.id === why?.check);
      if (why) expect([check?.found, check?.status === 'pass'], named(scene)).toEqual([why.text, false]);
    }
  });
  it('names no amount of money that is not in the scene', () => {
    for (const { scene, done } of all) {
      const amounts = textsOf(done.words).flatMap((t) => [...t.matchAll(/([\d.]*\d) (USDT|ZEC)\b/g)].map((m) => `${m[1]} ${m[2]}`));
      const settled = { settled: [], waiting: [], partly: ['20.00', '68.50', '40.00'], before: ['97.00'], over: ['50.00', '1.50', '21.50'], unread: [], 'same-block': [] }[scene.settled];
      const real = ['48.50', '20.00', '2.50', ...settled].map((a) => `${a} USDT`).concat('0.0692 ZEC', '0.05 ZEC');
      expect(amounts.filter((a) => !real.includes(a)), named(scene)).toEqual([]);
    }
  });
  it('repeats no flag that the headline has said, and leaves none out', () => {
    const said: Partial<Record<VerdictCode, VerdictFlag>> = { PAID_LATE: 'LATE', PAID_FROM_TRANSPARENT: 'FUNDED_FROM_TRANSPARENT', PAID_ON_TIME_SHIELDED_ONE_SOURCE: 'SINGLE_ZCASH_SOURCE' };
    for (const { scene, done } of all) {
      const { code, flags } = done.result.verdict;
      expect(done.words.also.map((a) => a.flag), named(scene)).toEqual(flags.filter((f) => f !== said[code]));
    }
  });

  /** What is public in a scene, from the scene alone. */
  function truth({ route, a, b, bnb, settled }: Scene): Record<keyof PublicFacts, string> {
    const answers = [a, b].map((how) => (how === 'down' || how === 'garbage' ? null : how === 'unknown' || how === 'elsewhere' ? 'other' : 'pays'));
    const hasRecord = !['other-deposit', 'no-quote', 'gone', 'down', 'garbage'].includes(route);
    const sent = answers.includes('pays') || (hasRecord && route !== 'pending') ? 'yes' : hasRecord || answers.includes('other') ? 'no' : 'maybe';
    // The transfer is read when the route names one, and the contract on its own.
    const isNamed = ['success', 'other-address', 'other-amount', 'other-both', 'other-asset', 'other-deposit', 'other-tx', 'no-amount', 'no-quote', 'bad-origin', 'surplus'].includes(route) || /^(unlisted|several)/.test(route);
    // An entry of the list is taken for the refund of a surplus only beside a delivery in full: with less, nothing is concluded.
    const isTransferRead = isNamed && (bnb === 'full' || bnb === 'settle-not-final' || (bnb === 'less' && route !== 'surplus') || bnb === 'late');
    const isContractRead = settled !== 'unread' && bnb !== 'down' && bnb !== 'wrong-chain';
    // A settle that is not final yet is no settle: the record is read at the last final block.
    const isStillOpen = (bnb === 'not-final' || bnb === 'settle-not-final') && (settled === 'settled' || settled === 'over' || settled === 'same-block');
    const isAtAddress = bnb !== 'elsewhere' && bnb !== 'invisible';
    const hasMoney = isAtAddress || settled === 'before' || settled === 'partly' || settled === 'over';
    // A route that is not done has not delivered yet, so what could not be read is not public either.
    const unread = hasRecord && ['pending', 'known', 'incomplete', 'processing', 'refunded', 'refunded-other', 'failed'].includes(route) ? 'no' : 'maybe';
    return {
      sent, refund: sent,
      arrived: isTransferRead ? 'yes' : isContractRead ? (hasMoney ? 'yes' : 'no') : unread,
      settled: isContractRead ? (settled !== 'waiting' && hasMoney && !isStillOpen ? 'yes' : 'no') : unread,
    };
  }
  it('knows what is public, and says "maybe" only where nobody answered', () => {
    for (const { scene, done } of all) {
      const { sent, refund, arrived, settled } = done.publicFacts;
      expect({ sent: sent.at, refund: refund.at, arrived: arrived.at, settled: settled.at }, named(scene)).toEqual(truth(scene));
    }
  });
});

describe('the sentences', () => {
  const FOUND: Array<[string, Partial<Scene>, CheckId, string]> = [
    ['all is well', {}, 'route', 'Done, with this address, this amount and this transaction'],
    ['all is well', {}, 'zcash-a', '0.0692 ZEC, no transparent input, in block 3702500'],
    ['all is well', {}, 'zcash-b', 'The same'],
    ['all is well', {}, 'bnb-transfer', '48.50 USDT on 5 Jan 2027, 09:00 UTC'],
    ['all is well', {}, 'settlement', "48.50 USDT moved to the payee's wallet"],
    ['the route has not seen it', { route: 'pending' }, 'route', 'The route has not seen the ZEC yet.'],
    ['the route knows of it', { route: 'known' }, 'route', 'The route knows of the ZEC and waits for it.'],
    ['too little ZEC', { route: 'incomplete' }, 'route', 'The route got less ZEC than it asked for.'],
    ['the route is at work', { route: 'processing' }, 'route', 'The route is converting the ZEC.'],
    ['done without a transaction', { route: 'no-hash' }, 'route', 'The route is done, and names no transaction on BNB Chain yet.'],
    ['a transaction that cannot be read', { route: 'bad-hash' }, 'bnb-transfer', "The route's list of transactions cannot be used, so nothing is concluded from it."],
    ['a refund', { route: 'refunded' }, 'route', 'The route sent the ZEC back to the refund address.'],
    ['a refund of another transaction', { route: 'refunded-other' }, 'route', 'The record tells of a refund, but not of this transaction.'],
    ['a failure', { route: 'failed' }, 'route', 'The route says that this payment failed.'],
    ['another address', { route: 'other-address' }, 'route', 'The record names another address, 0x2222…2222.'],
    ['another address and amount', { route: 'other-both' }, 'route', 'The record names another address, 0x2222…2222, and another amount, 2.50 USDT.'],
    ['another deposit address', { route: 'other-deposit' }, 'route', 'The record names another deposit address.'],
    ['another kind of exchange', { route: 'other-asset' }, 'route', 'The record names another kind of exchange.'],
    ['another Zcash transaction', { route: 'other-tx' }, 'route', 'The record names another Zcash transaction.'],
    ['no Zcash transaction in the record', { route: 'unlisted' }, 'route', 'Done, with this address and this amount. The route lists no Zcash transaction; this one is tied to it by the deposit address: according to Source A and Source B the payments there reached the amount with it'],
    ['one source says which was first', { route: 'unlisted-first-by-one' }, 'route', 'Done, with this address and this amount. The route lists no Zcash transaction; this one is tied to it by the deposit address: according to Source A the payments there reached the amount with it'],
    ['one source says which was first', { route: 'unlisted-first-by-one' }, 'zcash-b', 'It reports the same. But only Source A says that the amount was reached at the deposit address with this transaction.'],
    ['two Zcash transactions in the record', { route: 'several' }, 'route', 'Done, with this address and this amount. The route lists several Zcash transactions; this one is tied to it by the deposit address: according to Source A and Source B the payments there reached the amount with it'],
    ['two, and the other one brought the amount', { route: 'several-not-first' }, 'route', 'The route lists several Zcash transactions, and the amount was reached at the deposit address with another one.'],
    ['the amount was reached with another one', { route: 'unlisted-not-first' }, 'route', 'The route lists no Zcash transaction, and the amount was reached at the deposit address with another one.'],
    ['nobody knows the first', { route: 'unlisted-first-unread' }, 'route', 'The route lists no Zcash transaction, and the Zcash sources could not show that this one is the payment.'],
    ['no Zcash source to tie it by', { route: 'unlisted', a: 'down', b: 'down' }, 'route', 'The route lists no Zcash transaction, and the Zcash sources could not show that this one is the payment.'],
    ['no Zcash source has it yet', { route: 'unlisted', a: 'waiting', b: 'waiting' }, 'route', 'The route lists no Zcash transaction, and the Zcash sources have not confirmed this one yet.'],
    ['one Zcash source has it', { route: 'unlisted', b: 'unknown' }, 'route', 'The route lists no Zcash transaction, and the Zcash sources have not confirmed this one yet.'],
    ['ZEC for somebody else, not listed', { route: 'unlisted', a: 'elsewhere', b: 'elsewhere' }, 'route', 'The route lists no Zcash transaction, and the Zcash sources could not show that this one is the payment.'],
    ['an empty list is no other transaction', { route: 'unlisted-other-address' }, 'route', 'The record names another address, 0x2222…2222.'],
    ['a surplus was paid back', { route: 'surplus' }, 'bnb-transfer', '48.50 USDT on 5 Jan 2027, 09:00 UTC'],
    ['a surplus was paid back, and nobody knows that id', { route: 'surplus', a: 'timeless', b: 'timeless' }, 'bnb-transfer', '48.50 USDT on 5 Jan 2027, 09:00 UTC. The route lists one more transaction, and it is not known yet what that one did.'],
    ['the same, and too late', { route: 'surplus', a: 'timeless', b: 'timeless', bnb: 'late' }, 'bnb-transfer', '48.50 USDT on 5 Jan 2027, 09:00 UTC, after the expiry. The route lists one more transaction, and it is not known yet what that one did.'],
    ['one of two transactions is there, with too little', { route: 'surplus', bnb: 'less', settled: 'waiting' }, 'bnb-transfer', 'Not every transaction that the route names is visible on BNB Chain yet.'],
    ['a surplus was paid back, too late', { route: 'surplus', bnb: 'late' }, 'bnb-transfer', '48.50 USDT on 5 Jan 2027, 09:00 UTC, after the expiry.'],
    ['no amount that can be read', { route: 'no-amount' }, 'route', 'The record names no amount of ZEC that can be read.'],
    ['no quote in the record', { route: 'no-quote' }, 'route', 'The record of the route cannot be read in full, so nothing is concluded from it.'],
    ['no record', { route: 'gone' }, 'route', 'The route has no record of this payment. It may keep its records for a limited time only.'],
    ['the route is silent', { route: 'down' }, 'route', 'The route gave no answer that can be used.'],
    ['the route is silent', { route: 'down' }, 'zcash-a', '0.0692 ZEC, no transparent input, in block 3702500. Without the record of the route it is not known how much was asked for.'],
    ['the route is silent', { route: 'down' }, 'bnb-transfer', 'Without the record of the route the transaction on BNB Chain is not known.'],
    ['the route is silent', { route: 'down' }, 'settlement', "48.50 USDT moved to the payee's wallet. It could not be checked whether that was this payment."],
    ['too little ZEC on the chain', { a: 'short', b: 'short' }, 'zcash-a', 'It pays only 0.05 ZEC to the deposit address.'],
    ['too little ZEC on the chain', { a: 'short', b: 'short' }, 'zcash-b', 'The same, so it fails for the same reason.'],
    ['ZEC for somebody else', { a: 'elsewhere', b: 'elsewhere' }, 'zcash-a', 'It pays nothing to the deposit address.'],
    ['a transparent input', { a: 'transparent', b: 'transparent' }, 'zcash-a', 'It has 2 transparent inputs, so an address of the payer is public.'],
    ['no block yet', { a: 'waiting', b: 'waiting' }, 'zcash-a', 'The transaction waits for a block.'],
    ['nobody knows the id', { a: 'unknown', b: 'unknown' }, 'zcash-a', 'No Zcash source that answered knows this transaction.'],
    ['no Zcash source answers', { a: 'down', b: 'garbage' }, 'zcash-a', 'No Zcash source gave an answer that can be used.'],
    ['one Zcash source answers', { b: 'down' }, 'zcash-b', 'No second source gave an answer that can be used.'],
    ['the second does not know the id', { b: 'unknown' }, 'zcash-b', 'This source does not know the transaction.'],
    ['the second waits for a block', { b: 'waiting' }, 'zcash-b', 'For this source the transaction still waits for a block.'],
    ['the sources differ in the amount', { b: 'short' }, 'zcash-b', 'This source reports 0.05 ZEC to the deposit address.'],
    ['the sources differ in the inputs and the address', { a: 'elsewhere', b: 'transparent' }, 'zcash-b', 'This source reports 2 transparent inputs and 0.0692 ZEC to the deposit address.'],
    ['too little USDT', { bnb: 'less', settled: 'waiting' }, 'bnb-transfer', 'Only 20.00 USDT came.'],
    ['too late', { bnb: 'late' }, 'bnb-transfer', '48.50 USDT on 5 Jan 2027, 09:00 UTC, after the expiry.'],
    ['ZEC long after the USDT', { a: 'after', b: 'after' }, 'bnb-transfer', '48.50 USDT on 5 Jan 2027, 09:00 UTC. The ZEC was sent more than two hours after that, so it did not pay for this.'],
    ['no time of the ZEC', { a: 'timeless', b: 'timeless' }, 'bnb-transfer', '48.50 USDT came. No Zcash source gave a time, so it is not known which came first, the ZEC or the USDT.'],
    ['a transaction that brought nothing', { bnb: 'elsewhere' }, 'bnb-transfer', 'The transaction that the route names brought nothing to the address of this request.'],
    ['a transaction that is not there yet', { bnb: 'invisible' }, 'bnb-transfer', 'The transaction is not visible on BNB Chain yet.'],
    ['a block that is not final yet', { bnb: 'not-final', settled: 'waiting' }, 'bnb-transfer', 'The transaction is in a block that is not final yet. That takes a few seconds.'],
    ['a settle that is not final yet', { bnb: 'settle-not-final' }, 'settlement', 'The money was settled in a block that is not final yet. That takes a few seconds.'],
    ['two nodes, two answers', { bnb: 'contradicted' }, 'bnb-transfer', 'The BNB Chain nodes contradict each other, so nothing is concluded from their answers.'],
    ['no BNB Chain', { bnb: 'down' }, 'bnb-transfer', 'BNB Chain gave no answer that can be used.'],
    ['no BNB Chain', { bnb: 'down' }, 'settlement', 'The record of the contract could not be read.'],
    ['not settled', { settled: 'waiting' }, 'settlement', '48.50 USDT waits at the address of this request, and anyone can settle it.'],
    ['a part was settled earlier', { settled: 'partly' }, 'settlement', "Only 20.00 USDT moved to the payee's wallet. 48.50 USDT waits at the address of this request, and anyone can settle it."],
    ['paid twice, settled once', { settled: 'before' }, 'settlement', 'An earlier payment was settled. This one waits at the address of this request.'],
    ['more than was asked for', { settled: 'over' }, 'settlement', "50.00 USDT moved to the payee's wallet, more than was asked for"],
    ['settled in the same block, order unknown', { settled: 'same-block' }, 'settlement', "48.50 USDT moved to the payee's wallet in the same block. It could not be read whether this payment came before that."],
  ];
  it.each(FOUND)('%s: %j, %s', async (_, scene, id, text) => {
    const { done } = await play({ ...GOOD, ...scene });
    expect(done.words.checks.find((c) => c.id === id)?.found).toBe(text);
  });

  it('the two forms of a finished record that end in a paid verdict', async () => {
    for (const route of ['unlisted', 'surplus'] as const) {
      const { result, words, publicFacts } = (await play({ ...GOOD, route })).done;
      expect(result.verdict.code, route).toBe('PAID_ON_TIME_SHIELDED');
      expect(words.checks.map((c) => c.status), route).toEqual(ORDER.map(() => 'pass'));
      expect([publicFacts.sent, publicFacts.refund], route).toMatchObject([{ at: 'yes', zat: QUOTED }, { at: 'yes', address: REFUND }]);
      // Transparent inputs stay visible.
      expect((await play({ ...GOOD, route, a: 'transparent', b: 'transparent' })).done.result.verdict.code, route).toBe('PAID_FROM_TRANSPARENT');
    }
    const taken = (await play({ ...GOOD, route: 'unlisted-not-first' })).done;
    expect([taken.result.verdict.code, taken.words.why?.check]).toEqual(['NOT_VERIFIABLE', 'route']);
  });

  it('the refund of a surplus that nobody shows yet: in progress, and no sentence hides that the money came', async () => {
    const { result, words, publicFacts } = (await play({ ...GOOD, route: 'surplus', a: 'timeless', b: 'timeless' })).done;
    expect([result.verdict.code, words.headline, words.why?.check]).toEqual(['IN_PROGRESS', 'Payment in progress', 'bnb-transfer']);
    expect(publicFacts.arrived).toMatchObject({ at: 'yes', amount: usdt('48.5'), time: expect.any(Number) });
    expect(textsOf(words).join(' ')).not.toMatch(/not visible/);
  });
  it('one Zcash source alone says which payment was first: the weaker verdict, and its name beside the route', async () => {
    const one = (await play({ ...GOOD, route: 'unlisted-first-by-one' })).done;
    expect([one.result.verdict.code, one.words.why?.check]).toEqual(['PAID_ON_TIME_SHIELDED_ONE_SOURCE', 'zcash-b']);
    expect(one.result.trust.statement).toMatch(/is said by Source A alone\./);
    expect(one.words.checks[1]?.sources).toEqual([{ name: 'The route, NEAR Intents', url: one.result.checks[1]?.url, ms: 0 }, { name: 'Source A', url: null, ms: 0 }]);
    expect((await play({ ...GOOD, route: 'unlisted' })).done.words.checks[1]?.sources.map((s) => s.name)).toEqual(['The route, NEAR Intents', 'Source A', 'Source B']);
    // Beside another headline the flag says it, and it does not say that one source stands behind everything.
    const late = (await play({ ...GOOD, route: 'unlisted-first-by-one', bnb: 'late' })).done.words;
    expect(late.also).toEqual([{ flag: 'SINGLE_ZCASH_SOURCE', text: 'One Zcash source alone says that the amount was reached at the deposit address with this transaction.' }]);
  });

  it('what is expected', async () => {
    const { done, snapshot, terms: t } = await play(GOOD);
    if (snapshot.link.at !== 'ok') throw new Error('the link was refused');
    const address = snapshot.link.invoiceAddress;
    const short = `${address.slice(0, 6)}…${address.slice(-4)}`;
    expect(done.words.checks.map((c) => c.expected)).toEqual([
      'Complete terms, a deposit address and a transaction id',
      `48.50 USDT to ${short}, for this deposit and this Zcash transaction`,
      'At least 0.0692 ZEC to the deposit address, with no transparent input',
      'The same block, inputs and amounts as the first source',
      '48.50 USDT by 5 Jan 2027, 12:00 UTC',
      `48.50 USDT to the payee's wallet, ${t.payee.slice(0, 6)}…${t.payee.slice(-4)}`,
    ]);
    expect(done.words.checks[0]?.found).toBe(`They give the address ${short}`);
    expect(done.words).toMatchObject({ headline: 'Paid on time from shielded funds', why: null, also: [] });
    // Without a record of the route nobody knows how much was asked for.
    expect((await play({ ...GOOD, route: 'gone' })).done.words.checks[2]?.expected).toBe('ZEC to the deposit address, with no transparent input');
  });
  it('the verdict, its reason and what is true besides', async () => {
    const waiting = (await play({ ...GOOD, settled: 'waiting' })).done.words;
    expect(waiting.headline).toBe('Arrived at the address of this request, not settled to the payee yet');
    expect(waiting.why).toEqual({ check: 'settlement', text: '48.50 USDT waits at the address of this request, and anyone can settle it.' });
    const late = (await play({ ...GOOD, bnb: 'late', settled: 'over' })).done.words;
    expect(late).toMatchObject({ headline: 'Paid after the expiry', why: { check: 'bnb-transfer' }, also: [{ flag: 'OVERPAID', text: 'More came than this request asks for.' }] });
  });
  it('a receipt with data that is not valid: one check failed, and nobody was asked about the others', async () => {
    const t = terms({ amount: usdt('48.5') });
    const nobody = async (): Promise<never> => {
      throw new Error('nothing may be asked');
    };
    const result = await verifyReceipt({ terms: t, depositAddress: DEPOSIT, zcashTxid: 'not an id' }, { route: { status: nobody }, zcash: [], bnb: {} as never, ...DEPLOYMENT });
    const words = receiptWords({ terms: t, depositAddress: DEPOSIT, zcashTxid: 'not an id', address: PAYEE, result, answers: { route: null, none: false, zcash: new Map(), first: [] } }, () => [{ name: 'a source', url: null, ms: null }]);
    expect(words.why).toEqual({ check: 'terms', text: 'Something in this receipt is not valid, so nothing else was checked.' });
    expect(words.checks.slice(1).map((c) => [c.found, c.sources])).toEqual(Array.from({ length: 5 }, () => ['Not checked, because the check ended before this point.', []]));
  });
});

describe('who said it', () => {
  it('names the sources, links to the same records, and gives the time of the answer', async () => {
    const { done } = await play(GOOD);
    expect(done.words.checks.map((c) => c.sources.map((s) => s.name))).toEqual([['This device'], ['The route, NEAR Intents'], ['Source A'], ['Source B'], ['BNB Chain, node one', 'BNB Chain, node two'], ['BNB Chain, node one', 'BNB Chain, node two']]);
    expect(done.words.checks.map((c) => c.sources[0]?.url)).toEqual(done.result.checks.map((c) => c.url));
    expect(done.words.checks[2]?.sources[0]?.url).toBe(`https://zcash.example/a/${TXID}`);
    expect(done.words.checks.map((c) => c.sources[0]?.ms)).toEqual([null, 0, 0, 0, 0, 0]);
  });
  it('names all of several sources that gave no answer', async () => {
    const { done } = await play({ ...GOOD, a: 'down', b: 'down' });
    expect(done.words.checks[2]?.sources.map((s) => s.name)).toEqual(['Source A', 'Source B']);
  });
  it('links to nothing in a simulation, and says that the services are simulated', async () => {
    const { done } = await play(GOOD, { simulated: true });
    expect(done.words.checks.flatMap((c) => c.sources.map((s) => [s.name, s.url]))).toEqual([
      ['This device', null], ['The route, NEAR Intents (simulated)', null], ['Source A', null], ['Source B', null], ['BNB Chain, node one (simulated)', null], ['BNB Chain, node two (simulated)', null], ['BNB Chain, node one (simulated)', null], ['BNB Chain, node two (simulated)', null],
    ]);
  });
});

describe('what everyone can see', () => {
  const at = Date.UTC(2027, 0, 5, 9);
  it('holds the values that the check read', async () => {
    const { done, terms: t } = await play(GOOD);
    expect(done.publicFacts).toEqual({
      sent: { at: 'yes', zat: QUOTED, time: expect.any(Number) },
      refund: { at: 'yes', address: REFUND },
      arrived: { at: 'yes', amount: usdt('48.5'), time: expect.any(Number) },
      settled: { at: 'yes', payee: t.payee },
    });
    for (const f of [done.publicFacts.sent, done.publicFacts.arrived]) if (f.at === 'yes') expect(Math.abs((f.time ?? 0) - at)).toBeLessThan(3_600_000);
  });
  it('a shielded refund address that another wallet chose is shown, and called shielded', async () => {
    for (const refundTo of [SHIELDED_REFUND, `zs1${'q'.repeat(75)}`]) {
      const { done } = await play(GOOD, { refundTo });
      expect(done.publicFacts.refund).toEqual({ at: 'yes', address: refundTo, shielded: true });
      expect(done.result.verdict.code).toBe('PAID_ON_TIME_SHIELDED');
    }
  });
  it.each([
    ['another network', SHIELDED_REFUND.replace('u1', 'utest1')], ['capital letters', SHIELDED_REFUND.toUpperCase()], ['cut short', SHIELDED_REFUND.slice(0, 60)], ['much too long', `u1${'q'.repeat(600)}`],
    ['a line break', `${SHIELDED_REFUND}\n`], ['a space', ` ${SHIELDED_REFUND}`], ['a hidden character', `${SHIELDED_REFUND}\u202e`], ['other words', `${SHIELDED_REFUND} pay here`], ['a transparent one with a wrong checksum', `${REFUND.slice(0, -1)}${REFUND.endsWith('1') ? '2' : '1'}`],
    ['a list', [SHIELDED_REFUND]], ['nothing', null],
  ])('a remote text that is no address is not shown: %s', async (_name, refundTo) => {
    expect((await play(GOOD, { refundTo })).done.publicFacts.refund).toEqual({ at: 'yes', address: null });
  });
  it('without the record of the route: the refund address is public, and was not read here', async () => {
    expect((await play({ ...GOOD, route: 'down' })).done.publicFacts.refund).toEqual({ at: 'yes', address: null });
  });
  it('the route knows of the ZEC and no Zcash source does: sent, without an amount or a time', async () => {
    expect((await play({ ...GOOD, route: 'known', a: 'unknown', b: 'down' })).done.publicFacts.sent).toEqual({ at: 'yes', zat: null, time: null });
  });
  it('takes the time from whichever source has it', async () => {
    expect((await play({ ...GOOD, a: 'timeless' })).done.publicFacts.sent).toEqual({ at: 'yes', zat: QUOTED, time: expect.any(Number) });
  });
  it('a record of another deposit address says nothing about this payment', async () => {
    const { publicFacts } = (await play({ ...GOOD, route: 'other-deposit', a: 'down', b: 'down' })).done;
    expect([publicFacts.sent, publicFacts.refund]).toEqual([{ at: 'maybe' }, { at: 'maybe' }]);
  });
});
