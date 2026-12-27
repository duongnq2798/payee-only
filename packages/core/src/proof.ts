// The payer signs a receipt (SPEC section 7.1). A payment from shielded funds names no sender. The refund address, which
// the payer supplied and which the public record of the route holds, is the one thing in it that has a key: whoever can
// sign with it can say "this payment was mine", to whom they choose. Browser-safe.
import { base64urlnopad } from '@scure/base';
import { hexToBytes, toBytes, type Address } from 'viem';
import { MAX_REFERENCE_BYTES } from './constants.js';
import { TermsError } from './errors.js';
import { invoiceId } from './invoice.js';
import { decodeReceiptLink, encodeReceiptLink, hiddenCharacterIn, type LinkOptions, type ReceiptLinkData, type TermsOptions } from './terms.js';
import { isMainnetTransparentAddress } from './zcash/address.js';
import { zcashMessageSigner } from './zcash/message.js';

export interface PayerProof {
  /** Free text of the payer, part of what is signed: an order number, or for whom the proof is made. May be empty. */
  note: string;
  /** 65 bytes as lowercase hex without 0x, as the wallet gives them. */
  signature: string;
}

const SIGNATURE_RE = /^[0-9a-f]{130}$/;

/** Why this text cannot be the note of a proof; null when it can. The rules are those of a reference (SPEC section 4). */
export function proofNoteProblem(note: string): 'BAD_TEXT' | 'HIDDEN_CHARACTER' | 'TOO_LONG' | null {
  if (typeof note !== 'string' || !note.isWellFormed() || note !== note.trim()) return 'BAD_TEXT';
  if (hiddenCharacterIn(note) !== null) return 'HIDDEN_CHARACTER';
  return toBytes(note).length > MAX_REFERENCE_BYTES ? 'TOO_LONG' : null;
}

function checkNote(note: string): void {
  const problem = proofNoteProblem(note);
  if (problem !== null) throw new TermsError('BAD_PROOF', `the note of a proof cannot be used (${problem})`);
}

/**
 * The exact text that the wallet shows and signs. It names the request (whose id commits to the payee, the amount and the
 * factory) and the Zcash transaction, so that it fits this one payment and nothing else. The note stands last, and without
 * one there is no line for it, so that no two proofs share a text.
 */
export function payerProofMessage(receipt: ReceiptLinkData, note: string, factory: Address): string {
  checkNote(note);
  return ['Payee Only: this payment was mine.', `Request: ${invoiceId(receipt.terms, factory)}`, `Zcash transaction: ${receipt.zcashTxid}`, ...(note === '' ? [] : [`Note: ${note}`])].join('\n');
}

/**
 * A receipt link with the note, when there is one, and the signature behind it, both unpadded base64url. The signature stands
 * last because of what chats and mail programs leave out at the end of a link: 65 bytes never end in a dot, a dash or an underscore.
 */
export function encodeProofLink(origin: string, receipt: ReceiptLinkData, proof: PayerProof, opts: TermsOptions = {}): string {
  checkNote(proof.note);
  if (!SIGNATURE_RE.test(proof.signature)) throw new TermsError('BAD_PROOF', 'the signature is not 65 bytes in hex');
  const note = proof.note === '' ? [] : [base64urlnopad.encode(toBytes(proof.note))];
  return [encodeReceiptLink(origin, receipt, opts), ...note, base64urlnopad.encode(hexToBytes(`0x${proof.signature}`))].join('.');
}

/** Reads a receipt link with or without the signature of the payer. A pay link is refused. */
export function decodeProofLink(link: string, opts: LinkOptions): { receipt: ReceiptLinkData; proof: PayerProof | null } {
  const at = typeof link === 'string' ? link.indexOf('#') + 1 : 0;
  const parts = typeof link === 'string' ? link.slice(at).split('.') : [];
  if (parts.length !== 5 && parts.length !== 6) return { receipt: decodeReceiptLink(link, opts), proof: null };
  const receipt = decodeReceiptLink(link.slice(0, at) + parts.slice(0, 4).join('.'), opts);
  return { receipt, proof: decodeProof(parts.at(-1) as string, parts.length === 6 ? (parts[4] as string) : null) };
}

function decodeProof(signaturePart: string, notePart: string | null): PayerProof {
  if (notePart === '') throw new TermsError('BAD_PROOF', 'the note of a proof is empty');
  let proof: PayerProof;
  try {
    const signature = Array.from(base64urlnopad.decode(signaturePart), (b) => b.toString(16).padStart(2, '0')).join('');
    proof = { signature, note: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(base64urlnopad.decode(notePart ?? '')) };
  } catch {
    throw new TermsError('BAD_PROOF', 'the signature of the payer cannot be read');
  }
  if (!SIGNATURE_RE.test(proof.signature)) throw new TermsError('BAD_PROOF', 'the signature is not 65 bytes');
  checkNote(proof.note);
  return proof;
}

export type PayerProofResult =
  /** The refund address of this payment signed the note. */
  | { at: 'signed'; address: string }
  /** The signature is of another address, or of another text. It says nothing about this payment. */
  | { at: 'other' }
  /** The refund address that the record names cannot sign such a message (t3, or a shielded one), there is no record, or the
   *  signature could not be computed here. */
  | { at: 'unknown' };

/**
 * Whether the refund address of the payment signed the proof. `refundTo` comes from the record of the route for the
 * deposit address of this receipt, and only once the route check of `verifyReceipt` passed: that check ties the record to
 * the request. Never throws.
 */
export async function checkPayerProof(a: { receipt: ReceiptLinkData; proof: PayerProof; factory: Address; refundTo: unknown }): Promise<PayerProofResult> {
  const { receipt, proof, factory, refundTo } = a;
  if (typeof refundTo !== 'string' || !refundTo.startsWith('t1') || !isMainnetTransparentAddress(refundTo)) return { at: 'unknown' };
  let message: string;
  try {
    message = payerProofMessage(receipt, proof.note, factory);
  } catch {
    return { at: 'other' };
  }
  try {
    return (await zcashMessageSigner(message, proof.signature)) === refundTo ? { at: 'signed', address: refundTo } : { at: 'other' };
  } catch {
    return { at: 'unknown' };
  }
}
