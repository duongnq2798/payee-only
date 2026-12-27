// The whole command, without the network: arguments and sources in, lines out, exit code back.
import {
  BLOCKCHAIR_ZCASH_TX_URL, BNB_RPC_ALTERNATES, BNB_RPC_URL, LIGHTWALLETD_DEFAULT_HOST, ROUTE_BASE_URL, TermsError, USDT_DECIMALS, ZECBLOCK_API_URL,
  checkPayerProof, decodeProofLink, invoiceAddress, remoteText, verifyReceipt,
  type PayerProof, type PayerProofResult, type ReceiptLinkData, type VerdictCode, type VerifyResult, type VerifySources,
} from '@zecpay/core';
import { formatUnits } from 'viem';
import { DEPLOYMENT } from './deployment.js';

export type Sources = Pick<VerifySources, 'route' | 'zcash' | 'bnb'>;
/** Writes one line, or one block of lines, without the closing line break. */
export type Write = (text: string) => void;
export type ExitCode = 0 | 1 | 2 | 3 | 64;
/** For an error of this program that nothing else caught. Node would end with 1, which is a verdict here. */
export const CRASHED = 70;

/** 0: paid on time from shielded funds. 1: another final verdict. 2: it can still change, or could not be reached. See `exitCodeOf`. */
export const EXIT_CODES: Record<VerdictCode, 0 | 1 | 2> = {
  NOT_VERIFIABLE: 2,
  REFUNDED: 1,
  IN_PROGRESS: 2,
  PARTIALLY_PAID: 1,
  AWAITING_SETTLEMENT: 2,
  PAID_LATE: 1,
  PAID_FROM_TRANSPARENT: 1,
  PAID_ON_TIME_SHIELDED_ONE_SOURCE: 1,
  PAID_ON_TIME_SHIELDED: 0,
};

/** 3 stands apart from 2: a check contradicts the receipt, and asking again later does not change that. */
function exitCodeOf({ verdict, checks }: VerifyResult): 0 | 1 | 2 | 3 {
  if (verdict.code !== 'NOT_VERIFIABLE') return EXIT_CODES[verdict.code];
  const failed = checks.filter((c) => c.status === 'fail');
  // The record of the route is what the other checks compare with: when it does not fit, no other answer helps.
  const isFinal = failed.some((c) => c.id === 'route') || (failed.length > 0 && !checks.some((c) => c.status === 'unavailable'));
  return isFinal ? 3 : 2;
}

const USAGE = `usage: payeeonly-verify "<receipt link>" [--json]
A link that the payer signed works as well: the answer then says whether the signature fits.
exit codes:
  0   paid on time from shielded funds
  1   another final verdict: late, partly paid, refunded, from transparent funds, or seen by one Zcash source only
  2   no final verdict yet: it can still change, or a service gave no answer
  3   not verified: a check contradicts the receipt
  64  wrong use, or a link that cannot be read
  70  an error of this program`;

const origin = (url: string): string => new URL(url).origin;
export const SERVICES: readonly string[] = [
  `route status: ${origin(ROUTE_BASE_URL)}`,
  `ZecBlock: ${origin(ZECBLOCK_API_URL)}`,
  `Blockchair: ${origin(BLOCKCHAIR_ZCASH_TX_URL)}`,
  `lightwalletd: ${LIGHTWALLETD_DEFAULT_HOST}`,
  `BNB Chain RPC: ${[BNB_RPC_URL, ...BNB_RPC_ALTERNATES].map(origin).join(', ')}`,
];
const NOTICE = 'Nothing is sent anywhere except questions about this receipt to these public services.';

const jsonText = (value: unknown): string => JSON.stringify(value, (_k, v: unknown) => (typeof v === 'bigint' ? v.toString() : v), 2);

/** A decoding error may quote a few characters of the link, which a stranger wrote: none of them may steer the terminal. */
const linkError = (e: unknown): string =>
  e instanceof TermsError ? e.message.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '?') : remoteText(e instanceof Error ? e.message : e);

/** What the receipt claims. A verdict without it would say "paid" and not who was paid. */
const claimed = ({ terms }: ReceiptLinkData): string =>
  [
    'This receipt is about:',
    `  payee:           ${terms.payee}`,
    `  amount:          ${formatUnits(terms.amount, USDT_DECIMALS)} USDT`,
    `  reference:       ${terms.reference === '' ? '(none)' : remoteText(terms.reference)}`,
    `  expires:         ${new Date(Number(terms.expiry) * 1000).toISOString()}`,
    `  invoice address: ${invoiceAddress(terms, DEPLOYMENT)}`,
    'Compare these with your own request. Anyone can make a receipt for a payment to somebody else.',
    '',
  ].join('\n');

function report(r: VerifyResult): string {
  const lines: string[] = [];
  for (const c of r.checks) lines.push(`[${c.status.toUpperCase().padEnd(11)}] ${c.id.padEnd(12)} ${c.actual}`, `              link: ${c.url ?? 'none'}`);
  const v = r.verdict;
  lines.push('', `Verdict: ${v.code}. ${v.label}`);
  if (v.reason !== null) lines.push(`Reason: ${v.reason}`);
  lines.push(`Flags: ${v.flags.join(', ') || 'none'}`, r.trust.statement);
  return lines.join('\n');
}

const refundToOf = (record: unknown): unknown => (record as { quoteResponse?: { quoteRequest?: { refundTo?: unknown } } } | null)?.quoteResponse?.quoteRequest?.refundTo;

/** What the signature in the link says. It stands beside the verdict and changes neither it nor the exit code. */
function signedBy(payer: PayerProofResult, text: string): string {
  if (payer.at === 'signed') return `Payer: signed by the refund address of this payment, ${payer.address}. Note: ${text === '' ? '(none)' : remoteText(text)}`;
  if (payer.at === 'other') return 'Payer: the signature in this link is not that of the refund address of this payment.';
  return 'Payer: could not find out whether the refund address of this payment signed this receipt.';
}

export async function run(args: readonly string[], sources: Sources, out: Write, err: Write): Promise<ExitCode> {
  // pnpm hands a "--" through to the script.
  const rest = args.filter((a) => a !== '--');
  const json = rest.includes('--json');
  const links = rest.filter((a) => a !== '--json');
  const fail = (code: 2 | 64, error: string, hint: string): ExitCode => {
    if (json) out(jsonText({ error, exitCode: code }));
    else err(`${error}\n${hint}`);
    return code;
  };

  const link = links[0];
  if (link === undefined || links.length !== 1 || link.startsWith('-')) return fail(64, 'Wrong use.', USAGE);
  let receipt: ReceiptLinkData;
  let proof: PayerProof | null;
  try {
    ({ receipt, proof } = decodeProofLink(link, DEPLOYMENT));
  } catch (e) {
    return fail(64, `This receipt link cannot be read: ${linkError(e)}`, `Nothing was sent. ${USAGE}`);
  }

  // Said before the first question goes out.
  if (!json) {
    out([NOTICE, ...SERVICES.map((s) => `  ${s}`), ''].join('\n'));
    out(claimed(receipt));
  }
  let result: VerifyResult;
  let payer: PayerProofResult | null = null;
  // The record names the refund address, which is the only one that can speak for the payer.
  let record: unknown = null;
  const route: Sources['route'] = { status: async (address) => (record = await sources.route.status(address)) as Awaited<ReturnType<Sources['route']['status']>> };
  try {
    result = await verifyReceipt(receipt, { ...sources, route, ...DEPLOYMENT });
    if (proof !== null) {
      const fits = result.checks.some((c) => c.id === 'route' && c.status === 'pass');
      payer = await checkPayerProof({ receipt, proof, factory: DEPLOYMENT.factory, refundTo: fits ? refundToOf(record) : null });
    }
  } catch (e) {
    return fail(2, `No verdict could be reached: ${remoteText(e instanceof Error ? e.message : e)}`, 'Run the command again later.');
  }
  const exitCode = exitCodeOf(result);
  if (json) {
    const { verdict, checks, trust, settlement } = result;
    const { terms, depositAddress, zcashTxid } = receipt;
    out(jsonText({ notice: NOTICE, services: SERVICES, terms, invoiceAddress: invoiceAddress(terms, DEPLOYMENT), depositAddress, zcashTxid, verdict, checks, trust, settlement, payer: payer && (payer.at === 'signed' ? { ...payer, note: proof?.note } : payer), exitCode }));
  } else {
    out(report(result));
    if (payer !== null) out(signedBy(payer, proof?.note ?? ''));
  }
  return exitCode;
}
