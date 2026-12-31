// What everyone can see of a payment by now (docs/WEB.md section 3). Which facts are public follows from what happened,
// never from what this page has read: a fact that is public and was not read here is `yes` with a value of null.
import { isMainnetTransparentAddress, looksLikeShieldedAddress, type StatusResponse } from '@zecpay/core';
import { arrivalOf, recordOf, type Checked } from './receipt/words.js';
import { hasSaid, zatoshiFromString } from './rules.js';
import type { PaySnapshot, PublicFact, PublicFacts } from './types.js';

const NO = { at: 'no' } as const;
const MAYBE = { at: 'maybe' } as const;
type OnBnbChain = Pick<PublicFacts, 'arrived' | 'settled'>;
type OnZcash = Pick<PublicFacts, 'sent' | 'refund'>;

const refundToOf = (record: StatusResponse | null): unknown => record?.quoteResponse?.quoteRequest?.refundTo;

/** The transparent refund address that the public record of the route names; null when there is none. No other one can sign (docs/SPEC.md section 7.1). */
export function refundAddressOf(record: StatusResponse | null): string | null {
  const to = refundToOf(record);
  return typeof to === 'string' && isMainnetTransparentAddress(to) ? to : null;
}

/** A Sapling address has 78 characters, and a unified one with the receivers of today at most 213. There is room for receivers to come. */
const SHIELDED_LENGTH = { min: 78, max: 512 };
/** The same for the screen. Another wallet can choose a shielded address: the record names it to everyone all the same. */
function namedRefund(record: StatusResponse | null): { address: string | null; shielded?: true } {
  const to = refundToOf(record);
  const isShielded = looksLikeShieldedAddress(to) && to.length >= SHIELDED_LENGTH.min && to.length <= SHIELDED_LENGTH.max;
  return isShielded ? { address: to, shielded: true } : { address: refundAddressOf(record) };
}

/** The money at the address of the request, and the payee, whom the contract names with the first settle. `unread`: what holds without the state. */
function onBnbChain(state: { totalPaid: bigint; pending: bigint | null } | null, payee: `0x${string}`, unread: PublicFact<never>): OnBnbChain {
  if (state === null) return { arrived: unread, settled: unread };
  const came = state.totalPaid + (state.pending ?? 0n);
  return {
    arrived: came > 0n ? { at: 'yes', amount: came, time: null } : state.pending === null ? unread : NO,
    settled: state.totalPaid > 0n ? { at: 'yes', payee } : NO,
  };
}

/** For the page that pays. Null: the link was refused, so there is no payment to speak of. */
export function publicFactsOf(snapshot: PaySnapshot): PublicFacts | null {
  const { link, chain, pay, other } = snapshot;
  if (link.at !== 'ok') return null;
  const { amount, payee } = link.terms;
  const track = pay.at === 'sent' ? pay.track : null;
  const stage = track?.stage;
  const invoice = track?.invoice ?? (chain.at === 'ok' || chain.at === 'blocked' ? chain.invoice : null);
  // Of a payment from another wallet this page knows only what BNB Chain shows.
  const bnb = onBnbChain(invoice, payee, stage === 'converting' || hasSaid(other) ? MAYBE : NO);
  // Nothing is read any more for a payment that is over: what its end means is known.
  const hasArrived = stage === 'delivered' || stage === 'settled';
  return {
    ...onZcash(snapshot),
    arrived: hasArrived && bnb.arrived.at !== 'yes' ? { at: 'yes', amount, time: null } : bnb.arrived,
    settled: stage === 'settled' ? { at: 'yes', payee } : bnb.settled,
  };
}
function onZcash({ pay, other }: PaySnapshot): OnZcash {
  if (pay.at === 'sent' && pay.track.stage !== 'sent') {
    const { zcash, route } = pay.track;
    // Without an answer of a Zcash source it is what the wallet was asked for.
    return { sent: { at: 'yes', zat: zcash?.zat ?? zatoshiFromString(pay.zec), time: zcash?.time ?? null }, refund: { at: 'yes', address: route.refundTo } };
  }
  if (pay.at === 'unclear' && pay.seen.at === 'something') return { sent: { at: 'yes', zat: null, time: null }, refund: { at: 'yes', address: null } };
  // The wallet may have sent it, and nobody has shown it yet. Of another wallet there is only the word of the payer.
  const unseen = pay.at === 'sent' || pay.at === 'unclear' || hasSaid(other) ? MAYBE : NO;
  return { sent: unseen, refund: unseen };
}

/** For a receipt, from the answers that its check was given. */
export function publicFactsOfReceipt({ terms, depositAddress, result, answers }: Checked): PublicFacts {
  const read = recordOf(answers.route);
  // A record of this deposit address is about this payment, whatever the terms of the receipt say.
  const record = read?.quoteResponse?.quote?.depositAddress === depositAddress ? read : null;
  const isDone = record === null || record.status === 'SUCCESS';
  const bnb = onBnbChain(result.settlement.record, terms.payee, isDone ? MAYBE : NO);
  const transfer = result.checks.find((c) => c.id === 'bnb-transfer');
  const came = transfer ? arrivalOf(transfer) : null;

  // A transaction that pays somebody else says nothing about this payment.
  const paying = [...answers.zcash.values()].flatMap((tx) => {
    const zat = tx?.outputs.reduce((sum, o) => (o.address === depositAddress ? sum + o.valueZat : sum), 0n) ?? 0n;
    return tx && zat > 0n ? [{ zat, height: tx.height, time: tx.blockTime === null ? null : tx.blockTime * 1000 }] : [];
  });
  const tx = paying.find((p) => p.time !== null) ?? paying.find((p) => p.height !== null) ?? paying[0];
  const wasSent = tx !== undefined || (record !== null && record.status !== 'PENDING_DEPOSIT');
  const other = answers.zcash.size === 0 && record === null ? MAYBE : NO;
  return {
    sent: wasSent ? { at: 'yes', zat: tx?.zat ?? null, time: tx?.time ?? null } : other,
    refund: wasSent ? { at: 'yes', ...namedRefund(record) } : other,
    arrived: came ? { at: 'yes', amount: came.amount, time: came.reachedAt === null ? null : came.reachedAt * 1000 } : bnb.arrived,
    settled: bnb.settled,
  };
}
