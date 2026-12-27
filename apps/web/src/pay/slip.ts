// What the payer has filled in on this page for an open payment, and how the page answered: ticks, a typed id, notes, and
// which press is at work. It belongs to one payment. Another one starts with an empty slip.
import type { Note, PaySession, PaySnapshot } from '@payeeonly/session';
import { useEffect, useRef, useState } from 'react';
import { NO_ANSWERS, type Answers } from './view.ts';

export interface Slip {
  answers: Answers;
  /** The note for a signed receipt. Null: nothing was typed yet. */
  note: string | null;
  txid: string;
  /** Why the typed id was not taken. */
  txidNote: Note | null;
  /** Why the payment was not given up. */
  giveUpNote: Note | null;
  /** The payment could not be removed from this browser. */
  kept: boolean;
  /** The transaction on the screen is another one than before. */
  sentAgain: boolean;
  atWork: 'txid' | 'give-up' | 'forget' | 'check' | null;
}
export const EMPTY: Slip = { answers: NO_ANSWERS, note: null, txid: '', txidNote: null, giveUpNote: null, kept: false, sentAgain: false, atWork: null };

export interface SlipActions {
  answer(change: Partial<Answers>): void;
  typeNote(text: string): void;
  typeTxid(text: string): void;
  useTxid(): void;
  giveUp(): void;
  forget(): void;
  checkNow(): void;
}

/** Which payment is on the screen: a new deposit address is a new payment. */
const paymentOf = ({ pay }: PaySnapshot): string | null => ('depositAddress' in pay ? pay.depositAddress : null);

export function useSlip(session: PaySession | null, snapshot: PaySnapshot | null): { slip: Slip; slipActions: SlipActions } {
  const payment = snapshot && paymentOf(snapshot);
  const [held, setHeld] = useState<{ of: string | null; slip: Slip }>({ of: null, slip: EMPTY });
  const slip = held.of === payment ? held.slip : EMPTY;
  /** An answer that comes after the payment has left the screen changes nothing. */
  const change = (x: Partial<Slip>): void =>
    setHeld((h) => (h.of === payment ? { of: payment, slip: { ...h.slip, ...x } } : h));
  useEffect(() => setHeld((h) => (h.of === payment ? h : { of: payment, slip: EMPTY })), [payment]);

  const txid = snapshot?.pay.at === 'sent' ? snapshot.pay.txid : null;
  const last = useRef<{ payment: string | null; txid: string } | null>(null);
  useEffect(() => {
    if (txid === null) return;
    if (last.current?.payment === payment && last.current.txid !== txid) change({ sentAgain: true });
    last.current = { payment, txid };
  }, [payment, txid]);

  /** One press at a time, and its answer at its own place. */
  const press = (atWork: NonNullable<Slip['atWork']>, clear: Partial<Slip>, work: (s: PaySession) => Promise<Partial<Slip>>): void => {
    if (!session || slip.atWork) return;
    change({ ...clear, atWork });
    void work(session).then((x) => change({ ...x, atWork: null }));
  };
  return {
    slip,
    slipActions: {
      answer: (x) => change({ answers: { ...slip.answers, ...x }, giveUpNote: null }),
      typeNote: (text) => change({ note: text }),
      typeTxid: (text) => change({ txid: text, txidNote: null }),
      useTxid: () => press('txid', { txidNote: null }, async (s) => ({ txidNote: await s.useTxid(slip.txid) })),
      giveUp: () => press('give-up', { giveUpNote: null }, async (s) => ({ giveUpNote: await s.giveUp(slip.answers) })),
      forget: () => press('forget', { kept: false }, async (s) => ({ kept: !(await s.forget()) })),
      checkNow: () => press('check', {}, async (s) => (await s.checkNow(), {})),
    },
  };
}
