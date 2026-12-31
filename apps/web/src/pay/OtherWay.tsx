// The line under the main action: the way to another wallet, and the way back from there. It is quiet, and its place is kept
// in every row, so that nothing under it moves when a row changes by itself.
import { otherWay, type PaySession, type PaySnapshot } from '@payeeonly/session';
import { useEffect, useRef } from 'react';
import { Button } from '../kit/index.ts';
import type { Slip } from './slip.ts';
import type { Browser, Row } from './view.ts';

/** Where nothing has begun and nothing else has to end first. */
const OFFERS: readonly Row[] = ['looking', 'absent', 'found', 'wrong-network', 'connected'];

/** Where Noir Wallet cannot be, this way is one of two in the body, and stands there with its words (Before.tsx). */
const isInBody = (row: Row, browser: Browser): boolean => row === 'absent' && !browser.wallet;

/** The row that stood there before this one. */
export function useCameFrom(row: Row | null): Row | null {
  const rows = useRef<{ now: Row | null; before: Row | null }>({ now: null, before: null });
  if (rows.current.now !== row) rows.current = { now: row, before: rows.current.now };
  return rows.current.before;
}

interface OtherWayProps {
  held: { snapshot: PaySnapshot; session: Pick<PaySession, 'openOther' | 'closeOther'>; browser: Browser; slip: Slip } | null;
  row: Row;
  from: Row | null;
}

export function OtherWay({ held, row, from }: OtherWayProps) {
  const place = useRef<HTMLDivElement>(null);
  const isBack = from === 'other-asks' || from === 'other-open' || from === 'other-said';
  useEffect(() => {
    // Whoever comes back finds the focus where the way began.
    if (isBack && OFFERS.includes(row)) place.current?.closest('.sheet')?.querySelector<HTMLElement>('.body-view:not([inert]) .pay-there > button, .pay-way-on > button')?.focus();
  }, [row, isBack]);

  const { other } = held?.snapshot ?? {};
  const leads = held !== null && other?.at === 'open' && row === 'other-open' && !other.unsaved;
  const offers = held !== null && OFFERS.includes(row) && !isInBody(row, held.browser) && otherWay(held.snapshot).possible;
  /** The other wallet may have what it needs: then nobody goes back without having been asked. */
  const mayHaveSent = held !== null && (held.slip.copied || held.slip.elsewhere === 'sending' || held.slip.elsewhere === 'sent');
  return (
    <div ref={place} className="pay-way-on">
      {offers && (
        <Button key="there" kind="text" onPress={held.session.openOther}>
          Pay from another Zcash wallet
        </Button>
      )}
      {leads && (
        <Button key="back" kind="text" onPress={() => held.session.closeOther(mayHaveSent)}>
          {held.browser.wallet || held.snapshot.simulated ? 'Back to Noir Wallet' : 'Back'}
        </Button>
      )}
      {held !== null && row === 'other-asks' && (
        <Button key="nothing" kind="text" onPress={() => held.session.closeOther()}>
          I sent nothing from there
        </Button>
      )}
    </div>
  );
}
