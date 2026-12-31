// The payments that this browser has made in the simulation, as the app itself has stored them (docs/SESSION.md section 4).
// The stage reads them, for its links and for the time that runs faster, and never writes one.
import { keyPrefix, readPayLink } from '@payeeonly/session';
import { encodeReceiptLink } from '@zecpay/core';
import type { WorldValue } from '../ground/world.tsx';

export interface Payment {
  invoiceId: string;
  depositAddress: string;
  askedAt: number;
  /** From then on nothing of it can still be mined that nobody has seen. */
  openUntil: number;
  /** The wallet was asked, and the payment has come to no end. */
  open: boolean;
  /** Zcash has shown it in a block. */
  mined: boolean;
  /** Null as long as no transaction id counts. */
  receipt: string | null;
}
interface Stored {
  payLink: string;
  final: string | null;
  attempts: Array<{ depositAddress: string; askedAt: number; openUntil: number; ended: object | null; ids: Array<{ zcash: string | null }>; txid: string | null }>;
}

const SAID = `${keyPrefix(true)}other.`;

/** When the payer said last that another wallet has sent. Null: never, or it was taken back. */
export function saidIn({ ports: { store } }: WorldValue): number | null {
  try {
    const times = store.keys().filter((key) => key.startsWith(SAID)).map((key) => (JSON.parse(store.get(key) ?? '') as { at: number | null }).at ?? 0);
    return Math.max(0, ...times) || null;
  } catch {
    return null;
  }
}

const PAYMENTS = `${keyPrefix(true)}pay.`;

/** The newest first. A record that cannot be read is left to the page that shows it. */
export function paymentsIn({ ports, deployment }: WorldValue): Payment[] {
  const { store, page } = ports;
  const of = (key: string): Payment[] => {
    const { payLink, final, attempts } = JSON.parse(store.get(key) ?? '') as Stored;
    const link = readPayLink(payLink, deployment, page.origin);
    if (link.at !== 'ok') return [];
    return attempts.map(({ depositAddress, askedAt, openUntil, ended, ids, txid }) => ({
      invoiceId: link.invoiceId,
      depositAddress,
      askedAt,
      openUntil,
      open: ended === null && final === null,
      mined: ids.some((id) => id.zcash === 'paid'),
      receipt: txid === null ? null : encodeReceiptLink(page.origin, { terms: link.terms, depositAddress, zcashTxid: txid }, deployment),
    }));
  };
  const read = (key: string): Payment[] => {
    try {
      return of(key);
    } catch {
      return [];
    }
  };
  try {
    return store.keys().filter((key) => key.startsWith(PAYMENTS)).flatMap(read).sort((a, b) => b.askedAt - a.askedAt);
  } catch {
    // This browser keeps nothing for the site, so there is nothing to lead to.
    return [];
  }
}
