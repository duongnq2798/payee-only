// Reading the answers of Noir Wallet for a payment. Whatever the wallet answers or throws, nothing here throws, and no
// shielded address, balance or maximum leaves this file (docs/SESSION.md, rule P1).
import type { ZcashAccount, ZcashWallet } from '../ports.js';
import { NOIR_SHIELD_DECLINED, NOIR_SIGN_DECLINED, canBeMinedFor, mainnetAccount, openOutcome, releasesSendLock, saysNotSent, txidFrom, walletWords } from '../rules.js';
import { UNCLEAR, type Words } from '../texts.js';

/** Reading a property of a foreign object can throw as well (a getter, a proxy). */
function attempt<T>(read: () => T, otherwise: T): T {
  try {
    return read();
  } catch {
    return otherwise;
  }
}

/** How long a payment that this wallet is asked for now, or whose id is named now, can still be mined. */
export const minedFor = (wallet: ZcashWallet): number => canBeMinedFor(attempt(() => wallet.version(), null));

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

/** Whether the payer refused to sign or to shield. Only the words depend on it. */
export const saysDeclined = (e: unknown, what: 'sign' | 'shield'): boolean =>
  isRefusal(e) || attempt(() => (e as Error).message === (what === 'sign' ? NOIR_SIGN_DECLINED : NOIR_SHIELD_DECLINED), false);
/** Whether the wallet, asked to shield, may still do it: it gave no answer in time. */
export const gaveNoAnswer = (e: unknown): boolean => attempt(() => openOutcome(e).kind !== 'error', true);

/** `notSent`: the wallet itself says that it did not send. The outcome is open all the same (`saysNotSent`). */
export type SendAnswer = { at: 'txid'; txid: string } | { at: 'declined' } | { at: 'open'; words: Words; notSent?: true };

function answerOfError(e: unknown): SendAnswer {
  if (attempt(() => releasesSendLock(e), false)) return { at: 'declined' };
  if (attempt(() => saysNotSent(e), false)) return { at: 'open', words: UNCLEAR.notSent(walletWords(e)), notSent: true };
  const open = attempt(() => openOutcome(e), { kind: 'error' as const, txid: null });
  if (open.kind === 'no-answer') return { at: 'open', words: UNCLEAR.noAnswer() };
  if (open.kind === 'status-unknown') return { at: 'open', words: UNCLEAR.statusUnknown() };
  return { at: 'open', words: UNCLEAR.error(walletWords(e), open.txid) };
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
  return txid ? { at: 'txid', txid } : { at: 'open', words: UNCLEAR.noId() };
}
