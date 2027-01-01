import { useState } from 'react';
import { DEPLOYED } from '../ground/deployment.ts';
import { Button } from '../kit/index.ts';
import { aliveOf } from '../path/alive.ts';
import { PaymentPath } from '../path/index.ts';
import { WAYS_IN } from '../shared/simulation.ts';
import { FIRST, PAID } from './first.ts';
import { Kept, Written } from '../shared/Kept.tsx';
import { RealPayment } from './RealPayment.tsx';

/** What the page says first, and the ways in. Nobody can change it. */
const Words = () => (
  <div className="hero-text px-frame">
    <h1 data-clear className="text-headline">
      Request USDT, get <span className="min-[75rem]:whitespace-nowrap">paid from shielded ZEC</span>
    </h1>
    <p data-clear className="hero-lead">
      Send a link for an exact amount on BNB Chain. The payer approves one payment in Noir Wallet. Anyone can check the receipt.
    </p>
    <p data-clear className="hero-ways">
      {WAYS_IN.map(({ href, text }, i) => (
        <Button key={href} kind={i === 0 ? 'gold' : 'outline'} href={href}>
          {text}
        </Button>
      ))}
    </p>
    <RealPayment />
    {DEPLOYED === null && (
      <p data-clear className="hero-standing">
        <a className="link" href="#evidence">
          The contracts are not on BNB Chain yet
        </a>
      </p>
    )}
  </div>
);

/** The path of the example across the window, paid. */
export function Hero() {
  const [alive] = useState(aliveOf);
  const [plays, setPlays] = useState(true);
  const press = plays ? 'Pause' : 'Play';
  const turn = (): void => {
    alive.play(!plays);
    setPlays(!plays);
  };
  return (
    <div className="hero">
      {import.meta.env.SSR || import.meta.env.DEV ? (
        <Written id="hero">
          <Words />
        </Written>
      ) : (
        <Kept id="hero" />
      )}
      {/* Whatever moves by itself for longer than five seconds can be stopped (WCAG 2.2.2). */}
      <div className="hero-stop px-frame">
        <button data-clear type="button" aria-label={`${press} the picture`} onClick={turn}>
          <svg viewBox="0 0 14 14" aria-hidden="true">
            <path d={plays ? 'M2 1h3v12H2zM9 1h3v12H9z' : 'M2 1l11 6-11 6z'} fill="currentColor" />
          </svg>
          <span>{press}</span>
        </button>
      </div>
      <PaymentPath view="hero" run checks={PAID.checks} address={FIRST.address} paidTo={FIRST.address} along={alive.along} className="hero-path" />
    </div>
  );
}
