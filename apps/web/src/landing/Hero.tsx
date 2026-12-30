import { useState } from 'react';
import { DEPLOYED } from '../ground/deployment.ts';
import { Button } from '../kit/index.ts';
import { aliveOf } from '../path/alive.ts';
import { PaymentPath } from '../path/index.ts';
import { WAYS_IN } from '../shared/simulation.ts';
import { cheatView, type CheatSnapshot } from './cheat.ts';
import { Instrument } from './Instrument.tsx';
import { Kept, Written } from '../shared/Kept.tsx';
import { RealPayment } from './RealPayment.tsx';
import type { CheatActions } from './useCheat.ts';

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

/** The path of one payment across the window, and what a changed term does to it. */
export function Hero({ snapshot, actions }: { snapshot: CheatSnapshot; actions: CheatActions }) {
  const view = cheatView(snapshot);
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
            <path d={plays ? 'M4 1h3l-3 12H1zM10 1h3l-3 12H7z' : 'M2 1l11 6-11 6z'} fill="currentColor" />
          </svg>
          <span>{press}</span>
        </button>
      </div>
      <PaymentPath view="hero" run {...view.path} along={alive.along} className="hero-path" />
      <div className="hero-instrument px-frame">
        <div data-clear>
          <Instrument typed={snapshot.typed} view={view} actions={actions} />
        </div>
      </div>
    </div>
  );
}
