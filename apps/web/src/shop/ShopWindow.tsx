import '@payeeonly/checkout/button';
import type { ButtonState, PayeeOnlyElement, PaymentStatus } from '@payeeonly/checkout/button';
import { useEffect, useRef, useState, type DetailedHTMLProps, type HTMLAttributes } from 'react';
import type { ShopSnapshot } from './counter.ts';
import { Print } from './Print.tsx';
import { canOrderAgain } from './view.ts';

declare module 'react' {
  namespace JSX {
    interface IntrinsicElements {
      'payee-only': DetailedHTMLProps<HTMLAttributes<PayeeOnlyElement>, PayeeOnlyElement> & { check?: PayeeOnlyElement['check'] };
    }
  }
}

export interface ShopWindowProps {
  snapshot: ShopSnapshot;
  /** Whether the order has a button. One that was paid when the page was loaded has none, as docs/CHECKOUT.md asks. */
  button: boolean;
  check: NonNullable<PayeeOnlyElement['check']>;
  /** Null before the simulation is there. */
  order: (() => void) | null;
}

/** Whether the button shows what the server has answered. */
const shows = (button: ButtonState | null, { state, expired }: PaymentStatus): boolean =>
  state !== 'open' ? button === state : expired ? button === 'expired' : button === 'ready' || button === 'opened';

/** The button of packages/checkout, as it is. Only the question is a function of this page, in place of an address of a shop. */
function PayButton({ link, check, answer, shown, hear }: { link: string; check: ShopWindowProps['check']; answer: ShopSnapshot['answer']; shown: ButtonState | null; hear: (state: ButtonState) => void }) {
  const place = useRef<PayeeOnlyElement>(null);
  useEffect(() => {
    const button = place.current;
    const listen = (): void => void (button && hear(button.state));
    listen();
    button?.addEventListener('payeeonly:state', listen);
    return () => button?.removeEventListener('payeeonly:state', listen);
  }, [hear]);
  // It asks by itself from time to time. This page plays the server as well and knows at once: then it tells the button to ask.
  useEffect(() => {
    if (answer && !shows(shown, answer)) place.current?.refresh();
  }, [answer, shown]);
  return (
    <payee-only ref={place} check={check}>
      <a href={link} rel="noreferrer">
        Pay from shielded ZEC
      </a>
    </payee-only>
  );
}

/** A page of somebody else: its ground, its type and its colours are its own (styles/shop.css), and nothing of our kit is in it. */
export function ShopWindow({ snapshot, button, check, order: press }: ShopWindowProps) {
  const { order, making, failed } = snapshot;
  const title = useRef<HTMLHeadingElement>(null);
  const pay = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  const number = order?.number;
  const [shown, hear] = useState<ButtonState | null>(null);
  // The shop says nothing that the button above it does not say yet.
  const isPaid = order?.shippedAt != null && (!button || shown === 'paid' || shown === 'overpaid');
  // The press goes away with the goods, and the focus would fall to the top of the page. On a phone the payment would stand
  // under the edge of the window.
  useEffect(() => {
    if (pressed.current) {
      title.current?.focus({ preventScroll: true });
      pay.current?.scrollIntoView({ block: 'nearest' });
    }
    pressed.current = false;
  }, [number]);
  const buy = (words: string) => (
    <button
      type="button"
      className="shop-press"
      aria-disabled={press === null || making || undefined}
      onClick={() => {
        if (press === null || making) return;
        pressed.current = true;
        press();
      }}
    >
      {words}
    </button>
  );
  return (
    <section aria-label="The example shop" className="shop">
      <div className="shop-head">
        <p className="shop-name">Heron Lane Press</p>
        <p>An invented shop</p>
      </div>
      <div className="shop-goods">
        <Print />
        <div className="shop-side">
          <h2 ref={title} tabIndex={-1}>
            {order ? `Order ${order.number}` : 'Two herons'}
          </h2>
          {order ? <p>Two herons, screen print, 50 by 55 cm</p> : <p>Screen print in two colours, 50 by 55 cm</p>}
          {order === null && (
            <>
              <p className="shop-price">48.50 USDT</p>
              <p>{buy('Order the print')}</p>
            </>
          )}
          {order && button && (
            <div ref={pay} className="shop-pay">
              <PayButton key={order.link} link={order.link} check={check} answer={snapshot.answer} shown={shown} hear={hear} />
            </div>
          )}
          {isPaid && <p>Thank you. Here a real shop ships your print.</p>}
          {snapshot.answer?.state === 'part' && <p>Your part payment has come. Write to us.</p>}
          {canOrderAgain(snapshot) && (isPaid || order?.shippedAt == null) && <p>{buy(isPaid ? 'Order another one' : 'Make a new order')}</p>}
          {failed && <p role="alert">The order could not be made. This browser may keep nothing for this site. Try again.</p>}
        </div>
      </div>
    </section>
  );
}
