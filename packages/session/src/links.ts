// From a link to the facts of a request. The pinned deployment comes from the app, never from the link.
import { TermsError, decodePayLink, encodePayLink, invoiceAddress, invoiceId, refHash, type Terms } from '@zecpay/core';
import { SIMULATION_PREFIX, type Deployment } from './config.js';
import { LINK_REFUSED } from './texts.js';
import type { LinkView, RequestFacts } from './types.js';

/** Everything that follows from the terms. Throws TermsError when the terms may not stand in a link. */
export function factsOf(terms: Terms, deployment: Deployment, origin: string): RequestFacts {
  return {
    payLink: encodePayLink(origin, terms, deployment),
    terms,
    refHash: refHash(terms),
    invoiceId: invoiceId(terms, deployment.factory),
    invoiceAddress: invoiceAddress(terms, deployment),
  };
}

/** Whether a request was made in a simulation (T5). Without the space at the end, which an empty reference does not keep. */
export const isSimulatedRequest = (reference: string): boolean => reference.startsWith(SIMULATION_PREFIX.trimEnd());

/** Why a link is refused, for a snapshot. The words are this app's: those of the library repeat parts of the link (T1). */
export function linkRefusal(e: unknown): Extract<LinkView, { at: 'refused' }> {
  const code = e instanceof TermsError ? e.code : 'UNREADABLE';
  return { at: 'refused', code, text: LINK_REFUSED[code] };
}

/** Reads a pay link, or its part after `#`. Never throws. */
export function readPayLink(link: string, deployment: Deployment, origin: string): LinkView {
  try {
    return { at: 'ok', ...factsOf(decodePayLink(link, deployment), deployment, origin) };
  } catch (e) {
    return linkRefusal(e);
  }
}
