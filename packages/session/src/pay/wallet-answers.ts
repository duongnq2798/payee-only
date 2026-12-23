// Reading the answers of Noir Wallet for a payment. Whatever the wallet answers or throws, nothing here throws, and no
// shielded address, balance or maximum leaves this file (docs/SESSION.md, rule P1).
import type { ZcashAccount } from '../ports.js';
import { mainnetAccount, openOutcome, releasesSendLock, txidFrom, walletWords } from '../rules.js';
import { UNCLEAR } from '../texts.js';

/** Reading a property of a foreign object can throw as well (a getter, a proxy). */
function attempt<T>(read: () => T, otherwise: T): T {
  try {
    return read();
  } catch {
    return otherwise;
  }
}


export type AccountRead = { at: 'ok'; transparent: string } | { at: 'none' } | { at: 'wrong-network' } | { at: 'failed'; error: unknown };

/** The transparent address of the account, and only that. */
export async function readAccount(ask: () => Promise<ZcashAccount | null>): Promise<AccountRead> {
  try {
    const answer: unknown = await ask();
    if (typeof answer !== 'object' || answer === null) return { at: 'none' };
    const account = mainnetAccount(answer as ZcashAccount);
    return account ? { at: 'ok', transparent: account.transparent } : { at: 'wrong-network' };
  } catch (error) {
    return { at: 'failed', error };
  }
}

/** Whether the payer refused the connect window. Unlike a payment, nothing depends on it but the words. */
export const isRefusal = (e: unknown): boolean => attempt(() => (e as { name?: unknown } | null)?.name === 'UserRejectedError', false);

export type SendAnswer = { at: 'txid'; txid: string } | { at: 'declined' } | { at: 'open'; text: string };

function answerOfError(e: unknown): SendAnswer {
  if (attempt(() => releasesSendLock(e), false)) return { at: 'declined' };
  const open = attempt(() => openOutcome(e), { kind: 'error' as const, txid: null });
  if (open.kind === 'no-answer') return { at: 'open', text: UNCLEAR.noAnswer() };
  if (open.kind === 'status-unknown') return { at: 'open', text: UNCLEAR.statusUnknown() };
  return { at: 'open', text: UNCLEAR.error(walletWords(e), open.txid) };
}

/** Hands the payment to the wallet, once. Everything that is neither an id nor the one known decline stays open (M2). */
export async function askToSend(send: () => Promise<unknown>): Promise<SendAnswer> {
  let answer: unknown;
  try {
    answer = await send();
  } catch (e) {
    return answerOfError(e);
  }
  const txid = attempt(() => txidFrom(answer), null);
  return txid ? { at: 'txid', txid } : { at: 'open', text: UNCLEAR.noId() };
}
