// What somebody pasted, or opened, instead of a receipt link: read by the session itself, so that a link is refused in one
// way everywhere.
import { createReceiptSession, readPayLink } from '@payeeonly/session';
import type { WorldValue } from '../ground/world.tsx';
import { pathOf, type PageName } from '../pages.ts';

export type Pasted =
  /** `href`: the page of this site that checks it. */
  | { at: 'receipt'; href: string }
  /** `href`: the page where it can be paid. */
  | { at: 'pay'; href: string }
  | { at: 'refused'; text: string };

/** The page a link was made for: one that was copied out of the simulation is about money that only the simulation knows. */
const pageFor = (link: string, name: 'r' | 'pay', simulated: boolean): PageName => {
  const path = /^https?:\/\/[^/]+(\/[^#?]*)/.exec(link)?.[1];
  return (path === undefined ? simulated : path.includes('/demo/')) ? `demo/${name}` : name;
};

export function readPasted(typed: string, { ports, deployment }: WorldValue): Pasted {
  // A link has no spaces. An e-mail that breaks it into lines puts some there.
  const link = typed.replace(/\s+/g, '');
  if (link === '') return { at: 'refused', text: 'Paste a receipt link first.' };
  // Of any other text the session would say that another version of this app made it.
  if (!/#|^v\d/.test(link)) return { at: 'refused', text: 'This is not a receipt link. Copy the whole link, it has /r# in it.' };
  const receipt = createReceiptSession({ link, deployment, ports }).getSnapshot().link;
  if (receipt.at === 'ok') return { at: 'receipt', href: pathOf(pageFor(link, 'r', ports.simulated)) + new URL(receipt.receiptLink).hash };
  const pay = readPayLink(link, deployment, ports.page.origin);
  if (pay.at === 'ok') return { at: 'pay', href: pathOf(pageFor(link, 'pay', ports.simulated)) + new URL(pay.payLink).hash };
  return { at: 'refused', text: receipt.text };
}
