// A new payment request: what the payee typed becomes terms, and the terms become a link.
import { BNB_CHAIN_ID, MAX_REFERENCE_BYTES, USDT_BNB, USDT_DECIMALS, hiddenCharacterIn, type Terms } from '@zecpay/core';
import { getAddress, parseUnits, stringToBytes, zeroAddress, type Address } from 'viem';
import { LIMITS, SIMULATION_PREFIX, type Deployment } from '../config.js';
import { checkPayee } from '../invoices.js';
import { factsOf, isSimulatedRequest, readPayLink } from '../links.js';
import { sameContent } from '../live.js';
import type { Ports } from '../ports.js';
import type { Book, CreateRequestResult, Draft, DraftCheck, DraftProblem } from '../types.js';
import { CREATE, DRAFT } from './texts.js';

/** The value a field stands for, or what is wrong with it. */
type Field<T> = { value: T } | { problem: DraftProblem };

function payeeOf(typed: string, deployment: Deployment): Field<Address> {
  const text = typed.trim();
  if (text === '') return { problem: DRAFT.payeeEmpty };
  if (!/^0x[0-9a-fA-F]{40}$/.test(text)) return { problem: DRAFT.payeeForm };
  const digits = text.slice(2);
  const address = getAddress(text.toLowerCase());
  // One case only carries no checksum. Mixed case is one, and it must be right.
  const oneCase = digits === digits.toLowerCase() || digits === digits.toUpperCase();
  if (!oneCase && text !== address) return { problem: DRAFT.payeeChecksum };
  if (address === zeroAddress) return { problem: DRAFT.payeeZero };
  if (address === USDT_BNB) return { problem: DRAFT.payeeToken };
  if ([deployment.factory, deployment.vaultImplementation].some((a) => a.toLowerCase() === address.toLowerCase())) return { problem: DRAFT.payeeContract };
  return { value: address };
}

function amountOf(typed: string): Field<bigint> {
  const text = typed.trim();
  if (text === '') return { problem: DRAFT.amountEmpty };
  if (text.includes(',')) return { problem: DRAFT.amountComma };
  if (!/^\d{1,7}(\.\d{1,6})?$/.test(text)) return { problem: /^0*[1-9]\d{7,}(\.\d*)?$/.test(text) ? DRAFT.amountLarge : DRAFT.amountForm };
  // parseUnits works on the digits of the text: no floating point is involved.
  const amount = parseUnits(text, USDT_DECIMALS);
  if (amount < LIMITS.minRequest) return { problem: DRAFT.amountSmall };
  if (amount > LIMITS.maxRequest) return { problem: DRAFT.amountLarge };
  return { value: amount };
}

function expiryOf(expiry: number, now: number): Field<bigint> {
  if (!Number.isSafeInteger(expiry)) return { problem: DRAFT.expiryForm };
  // In whole seconds, so that "one hour from now" is an hour in every part of a second.
  const left = expiry - Math.floor(now / 1000);
  if (left < LIMITS.minExpirySeconds) return { problem: DRAFT.expiryShort };
  if (left > LIMITS.maxExpirySeconds) return { problem: DRAFT.expiryLong };
  return { value: BigInt(expiry) };
}

/**
 * Every space character becomes U+0020, runs are joined, both ends are cut. Nothing else is touched: `trim` would also
 * take away line breaks and U+FEFF without a word, and a Unicode normalisation would change what was typed.
 */
const withPlainSpaces = (text: string): string => text.replace(/\p{Zs}+/gu, ' ').replace(/^ | $/g, '');

/** T5: a request made in a simulation says so in its terms. A reference that says so already is left as it is. */
function referenceOf(typed: string, simulated: boolean): string {
  const reference = withPlainSpaces(typed);
  return simulated && !isSimulatedRequest(reference) ? withPlainSpaces(SIMULATION_PREFIX + reference) : reference;
}

function referenceProblem(reference: string, simulated: boolean): DraftProblem | null {
  if (!simulated && isSimulatedRequest(reference)) return DRAFT.referenceSimulation;
  const hidden = hiddenCharacterIn(reference);
  if (hidden !== null) return DRAFT.referenceHidden(hidden);
  const bytes = stringToBytes(reference).length;
  return bytes > MAX_REFERENCE_BYTES ? DRAFT.referenceLong(bytes) : null;
}

/** Every problem of a draft, each with its field. `now` in milliseconds; `simulated` as in the ports. */
export function checkDraft(draft: Draft, x: { now: number; deployment: Deployment; simulated: boolean }): DraftCheck {
  const payee = payeeOf(draft.payee, x.deployment);
  const amount = amountOf(draft.amount);
  const expiry = expiryOf(draft.expiry, x.now);
  const reference = referenceOf(draft.reference, x.simulated);
  const refProblem = referenceProblem(reference, x.simulated);
  if ('value' in payee && 'value' in amount && 'value' in expiry && refProblem === null) {
    const terms = { chainId: BNB_CHAIN_ID, token: USDT_BNB, payee: payee.value, amount: amount.value, expiry: expiry.value, reference };
    return { problems: [], reference, terms };
  }
  const problems = [payee, amount, expiry].flatMap((f) => ('problem' in f ? [f.problem] : []));
  return { problems: refProblem === null ? problems : [...problems, refProblem], reference, terms: null };
}

/** Creates a request: checks the draft and the payee, makes the link, reads it back, and puts it into the book. Never throws. */
export async function createRequest(
  draft: Draft,
  x: { deployment: Deployment; ports: Pick<Ports, 'simulated' | 'bnb' | 'clock' | 'page' | 'salt'>; book: Pick<Book, 'add'> },
): Promise<CreateRequestResult> {
  const { deployment, ports, book } = x;
  const { terms, problems } = checkDraft(draft, { now: ports.clock.now(), deployment, simulated: ports.simulated });
  if (terms === null) return { problems };
  const payee = await checkPayee(ports, deployment, terms.payee);
  if (payee.at === 'no-factory') return { refused: CREATE.noFactory };
  if (payee.at === 'flagged') return { refused: CREATE.payeeFlagged };
  if (payee.at === 'unread') return { refused: CREATE.chainUnread(payee.text) };
  const facts = linkFor(terms, deployment, ports);
  return facts === null ? { refused: CREATE.linkFailed } : { facts, kept: book.add(facts) };
}

/** The facts of the finished request, or null when its link does not say exactly the same after it is read back. */
function linkFor(terms: Omit<Terms, 'salt'>, deployment: Deployment, ports: Pick<Ports, 'page' | 'salt'>) {
  try {
    const facts = factsOf({ ...terms, salt: ports.salt() }, deployment, ports.page.origin);
    return sameContent(readPayLink(facts.payLink, deployment, ports.page.origin), { at: 'ok', ...facts }) ? facts : null;
  } catch {
    return null;
  }
}
