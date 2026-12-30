import { DEPLOYED } from '../ground/deployment.ts';
import { Button } from '../kit/index.ts';
import { PaymentPath } from '../path/index.ts';
import { WAYS_IN } from '../shared/simulation.ts';
import { cheatView, type CheatSnapshot } from './cheat.ts';
import { Instrument } from './Instrument.tsx';
import { Kept, Written } from '../shared/Kept.tsx';
import { RealPayment } from './RealPayment.tsx';
import type { CheatActions } from './useCheat.ts';

/** The path of one payment across the window, and what a changed term does to it. */
export function Hero({ snapshot, actions }: { snapshot: CheatSnapshot; actions: CheatActions }) {
  const view = cheatView(snapshot);
  return (
    <div className="hero">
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
        {import.meta.env.SSR || import.meta.env.DEV ? (
          <Written id="real">
            <RealPayment />
          </Written>
        ) : (
          <Kept id="real" />
        )}
        {DEPLOYED === null && (
          <p data-clear className="hero-standing">
            <a className="link" href="#evidence">
              The contracts are not on BNB Chain yet
            </a>
          </p>
        )}
      </div>
      <PaymentPath view="hero" run {...view.path} className="hero-path" />
      <div className="hero-instrument px-frame">
        <div data-clear>
          <Instrument typed={snapshot.typed} view={view} actions={actions} />
        </div>
      </div>
    </div>
  );
}
