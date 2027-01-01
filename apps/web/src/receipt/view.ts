// What stands on the sheet of a receipt, from its snapshot (docs/WEB.md section 3, "/r"). Rules only; ReceiptSheet.tsx draws them.
import type { ReceiptSnapshot } from '@payeeonly/session';
import { inUsdt, moment, span } from '../ground/format.ts';
import type { MarkState } from '../kit/mark.tsx';
import type { Settling } from '../shared/index.ts';
import { REQUEST } from '../shared/request.ts';

export interface Verdict {
  mark: MarkState;
  headline: string;
  /** "4 of 6 checks pass.", and what the headline is short of. Only beside the tick of a request that was paid, where not all of them do. */
  tally: string | null;
  /** The check it rests on, in the words of the session, and what is true besides. */
  reasons: string[];
}
/** The state of the request on BNB Chain. It is no part of the verdict. */
export interface OnChain {
  mark: MarkState;
  word: string;
  text: string;
  /** Said where a reader could take the state for the verdict. */
  limit: string | null;
}
export interface ReceiptView {
  /** At the head of the sheet. Without a mark once there is a verdict: the verdict has its own. */
  head: { mark: MarkState | null; word: string };
  /** Null: nothing runs yet, and its place is kept. */
  verdict: Verdict | null;
  /** Null: it is being read. `said`: the verdict has said it already. */
  chain: OnChain | 'said' | null;
  /** When the page looks again, or that it has stopped. Null: nothing changes any more by itself. */
  next: string | null;
  /** What stands in the place of the main action. */
  action: 'settle' | 'check' | null;
}

/** Whether money waits here or was just settled, and whether a press for it is still at work. */
export type Settles = 'no' | 'offered' | 'at-work';
export const settlesOf = (at: Settling | null, stands: boolean): Settles =>
  !stands || at === null ? 'no' : ['preparing', 'wallet', 'confirming'].includes(at.snapshot.settle.at) ? 'at-work' : 'offered';

type Done = Extract<ReceiptSnapshot['check'], { at: 'done' }>;

export const BEING_CHECKED: Verdict = { mark: 'now', headline: 'Being checked', tally: null, reasons: [] };

function chainOf({ check, invoice }: ReceiptSnapshot): OnChain | null {
  if (invoice === null) return check.at === 'done' || check.at === 'failed' ? { mark: 'unknown', word: 'Could not check', text: 'BNB Chain gave no answer about this request.', limit: null } : null;
  const { status, totalPaid, pending } = invoice;
  const facts = [totalPaid > 0n ? `${inUsdt(totalPaid)} moved to the payee.` : '', pending > 0n ? `${inUsdt(pending)} waits to be settled.` : ''].filter((f) => f !== '');
  const isAlone = check.at === 'failed' || (check.at === 'done' && check.result.verdict.code === 'NOT_VERIFIABLE');
  return { ...REQUEST[status], text: facts.join(' ') || 'Nothing has arrived.', limit: isAlone && facts.length > 0 ? 'This is about the request. It does not confirm this payment.' : null };
}

function markOf({ result, words }: Done, looks: boolean): MarkState {
  switch (result.verdict.code) {
    case 'IN_PROGRESS':
      return looks ? 'now' : 'partway';
    case 'AWAITING_SETTLEMENT':
    case 'PARTIALLY_PAID':
      return 'partway';
    case 'REFUNDED':
      return 'refused';
    case 'NOT_VERIFIABLE':
      return words.checks.find((c) => c.id === words.why?.check)?.status === 'fail' ? 'refused' : 'unknown';
    default:
      return 'done';
  }
}

/** What the headline is short of. Which check says so, and why, stands at that check. */
const BESIDES: Partial<Record<Done['result']['verdict']['code'], string>> = {
  PAID_ON_TIME_SHIELDED_ONE_SOURCE: 'Only one source confirms that shielded funds paid this.',
  PAID_FROM_TRANSPARENT: "The payer's address is visible.",
};

function tallyOf(check: Done, mark: MarkState): string | null {
  const { checks } = check.words;
  const passed = checks.filter((c) => c.status === 'pass').length;
  if (mark !== 'done' || passed === checks.length) return null;
  return [`${passed} of ${checks.length} checks pass.`, BESIDES[check.result.verdict.code] ?? []].flat().join(' ');
}

/** Whether the verdict can still change by itself: as long as it does, the page looks again. */
const isOpen = ({ result }: Done): boolean => result.verdict.code === 'IN_PROGRESS' || result.verdict.code === 'AWAITING_SETTLEMENT';

function nextOf(check: Done, at: number | null, now: number | null): string | null {
  if (at === null) return isOpen(check) ? 'This page has stopped looking. Check again to see what is new.' : null;
  if (now === null) return 'The page looks again by itself.';
  return now >= at ? 'Looking now' : `The page looks again by itself in ${span(Math.max(at - now, 1000))}.`;
}

/** All of the money waits and none was settled: the verdict says that in two lines, and the button is there for it, with who may press
 *  it. The state would say it once more. What an earlier payment has moved is news, and stands there. Null: it is not so. */
const waitsOf = ({ result }: Done, invoice: ReceiptSnapshot['invoice']): string | null =>
  result.verdict.code === 'AWAITING_SETTLEMENT' && invoice?.status === 'arrived' && invoice.totalPaid === 0n ? `${inUsdt(invoice.pending)} waits at the address of this request.` : null;

/** Null as a snapshot: there is none yet, as in the static HTML. */
export function receiptView(receipt: ReceiptSnapshot | null, { now, settles }: { now: number | null; settles: Settles }): ReceiptView {
  if (receipt === null) return { head: { mark: 'waiting', word: 'Waiting' }, verdict: null, chain: null, next: null, action: null };
  const { check } = receipt;
  const chain = chainOf(receipt);
  if (check.at === 'failed') {
    return {
      head: { mark: 'unknown', word: 'Not checked' },
      verdict: { mark: 'unknown', headline: 'Could not check', tally: null, reasons: [check.text] },
      chain,
      next: null,
      // One press at a time: what the wallet was asked for comes to its end first.
      action: settles === 'at-work' ? 'settle' : 'check',
    };
  }
  const action = settles === 'no' ? null : 'settle';
  if (check.at === 'done') {
    const { headline, why, also } = check.words;
    const next = receipt.nextCheckAt;
    const mark = markOf(check, next !== null);
    const waits = waitsOf(check, receipt.invoice);
    const reason = waits ?? (BESIDES[check.result.verdict.code] === undefined ? why?.text : undefined);
    return {
      head: { mark: null, word: `Checked ${moment(check.finishedAt)}` },
      verdict: { mark, headline, tally: tallyOf(check, mark), reasons: [...(reason === undefined ? [] : [reason]), ...also.map((a) => a.text)] },
      chain: waits === null ? chain : 'said',
      next: nextOf(check, next, now),
      action,
    };
  }
  return { head: { mark: 'now', word: 'Checking' }, verdict: BEING_CHECKED, chain, next: null, action };
}
