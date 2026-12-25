// The picture in every state, for /_states and for drives/path.ts. Each in a place like that of its page.
import type { ReactElement } from 'react';
import { CHECK_GATES, PaymentPath, PoolPicture, type PaymentPathProps } from './PaymentPath.tsx';
import type { CheckId, GateState, Reach } from './model.ts';

const PAID = '0x743d35Cc6634C0532925a3b844Bc454e44387F6a';
const OTHERS = ['0x24661111111111111111111111111111111102A2', '0x9b31222222222222222222222222222222225cE7', '0x51c0333333333333333333333333333333338d04'] as const;

const all = (state: GateState): Record<CheckId, GateState> => Object.fromEntries(CHECK_GATES.map((id) => [id, state])) as Record<CheckId, GateState>;
const passed: PaymentPathProps = { view: 'hero', checks: all('pass'), address: PAID, paidTo: PAID };
/** What the checks of the library say of a receipt with a changed term. */
const changed: PaymentPathProps = { ...passed, address: OTHERS[0], checks: { ...all('pass'), route: 'fail', 'bnb-transfer': 'fail', settlement: 'pending' } };

/** A page around the hero: what it puts over the picture. */
const Hero = (props: PaymentPathProps) => (
  <main className="relative">
    <div className="px-frame pt-24 xl:absolute xl:top-0 xl:left-0">
      <h1 data-clear className="max-w-[52rem] text-headline">Request USDT, get paid from shielded ZEC</h1>
      <p data-clear className="mt-4 max-w-[27rem] text-lead">Send a link for an exact amount on BNB Chain. The payer approves one payment.</p>
      <p data-clear className="mt-6 h-12 w-[20rem] rounded-[8px] border border-line" />
    </div>
    <PaymentPath {...props} />
    <div className="px-frame xl:absolute xl:right-0 xl:bottom-0">
      <div data-clear className="h-[13rem] border-t border-line xl:w-[38rem]" />
    </div>
  </main>
);
const Card = (props: PaymentPathProps) => (
  <main className="px-frame py-12">
    <div className="max-w-[36rem]">
      <PaymentPath {...props} view="card" />
    </div>
  </main>
);
const Strip = (props: PaymentPathProps) => (
  <main className="px-frame py-12">
    <PaymentPath {...props} view="strip" />
  </main>
);

const gates = CHECK_GATES.flatMap((id) =>
  (['fail', 'pending', 'unavailable', 'waiting'] as const).map((state) => {
    // What stands behind the gate has not been reached, but for the results that do not hang on it.
    const checks = { ...all('pass'), ...Object.fromEntries(CHECK_GATES.slice(CHECK_GATES.indexOf(id) + 1).map((later) => [later, state === 'fail' ? 'unavailable' : 'waiting'])), [id]: state };
    return { name: `${id}-${state}`, element: <Hero {...passed} checks={checks} /> };
  }),
);

export const STATES: Array<{ name: string; element: ReactElement }> = [
  { name: 'hero', element: <Hero {...passed} /> },
  { name: 'hero-run', element: <Hero {...passed} run /> },
  { name: 'hero-changed', element: <Hero {...changed} /> },
  { name: 'hero-waiting', element: <Hero {...passed} checks={{}} /> },
  { name: 'hero-one-source', element: <Hero {...passed} checks={{ ...all('pass'), 'zcash-b': 'unavailable' }} /> },
  { name: 'card', element: <Card {...passed} /> },
  { name: 'card-changed', element: <Card {...changed} /> },
  { name: 'card-waiting', element: <Card {...passed} checks={{}} /> },
  ...OTHERS.map((address, i) => ({ name: `card-new-${i + 1}`, element: <Card view="card" address={address} /> })),
  { name: 'card-new-empty', element: <Card view="card" address={null} /> },
  ...([0, 1, 2, 3, 4, 5] as const satisfies readonly Reach[]).map((reach) => ({ name: `strip-${reach}`, element: <Strip view="strip" reach={reach} address={PAID} paidTo={PAID} /> })),
  { name: 'pool', element: <main className="px-frame py-12"><PoolPicture /></main> },
  ...gates,
];
