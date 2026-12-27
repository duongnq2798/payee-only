// What somebody pasted, or opened, instead of a receipt link: read by the session itself, so that a link is refused in one
// way everywhere.
import { SIMULATION_PREFIX, createReceiptSession, readPayLink } from '@payeeonly/session';
import type { Terms } from '@zecpay/core';
import type { WorldValue } from '../ground/world.tsx';
import { pathOf } from '../pages.ts';

export type Pasted =
  /** `href`: the page of this site that checks it. `simulated`: it was made in the simulation, and no real service knows of it. */
  | { at: 'receipt'; href: string; simulated: boolean }
  /** `href`: the page where it can be paid. */
  | { at: 'pay'; href: string }
  | { at: 'refused'; text: string };

/** The terms say it themselves, whatever address stands before them (docs/SESSION.md, T5). */
const isSimulated = ({ reference }: Terms): boolean => reference.startsWith(SIMULATION_PREFIX.trim());
const hrefOf = (name: 'r' | 'pay', simulated: boolean, link: string): string => pathOf(simulated ? `demo/${name}` : name) + new URL(link).hash;

export function readPasted(typed: string, { ports, deployment }: WorldValue): Pasted {
  // A link has no spaces. An e-mail that breaks it into lines puts some there.
  const link = typed.replace(/\s+/g, '');
  if (link === '') return { at: 'refused', text: 'Paste a receipt link first.' };
  // Of any other text the session would say that another version of this app made it.
  if (!/#|^v\d/.test(link)) return { at: 'refused', text: 'This is not a receipt link. Copy the whole link, it has /r# in it.' };
  const receipt = createReceiptSession({ link, deployment, ports }).getSnapshot().link;
  if (receipt.at === 'ok') {
    const simulated = isSimulated(receipt.terms);
    return { at: 'receipt', href: hrefOf('r', simulated, receipt.proofLink ?? receipt.receiptLink), simulated };
  }
  const pay = readPayLink(link, deployment, ports.page.origin);
  if (pay.at === 'ok') return { at: 'pay', href: hrefOf('pay', isSimulated(pay.terms), pay.payLink) };
  return { at: 'refused', text: receipt.text };
}
