// Every state of the example shop, for /_states#shop/<name>, each with a button that has just heard that answer.
import type { PaymentStatus } from '@payeeonly/checkout/button';
import { BandScreen } from '../demo/SimulationBand.tsx';
import { SideScreen } from '../demo/SimulationSide.tsx';
import { bandOf, sideOf } from '../demo/view.ts';
import { simulatedWorld } from '../ground/simulated.ts';
import { staged, type State } from '../shared/staged.tsx';
import { START } from '../shared/stages.ts';
import { counterFor, type ShopSnapshot } from './counter.ts';
import { ShopScreen } from './ShopScreen.tsx';

const Shown = ({ s, check, button = true, open = true }: { s: ShopSnapshot; check?: () => Promise<PaymentStatus>; button?: boolean; open?: boolean }) => (
  <ShopScreen
    name="demo/shop"
    band={<BandScreen view={bandOf('demo/shop', null)} holdTime={() => {}} />}
    beside={<SideScreen view={sideOf('demo/shop', null)} actions={null} />}
    snapshot={s}
    button={button}
    check={check ?? (() => new Promise(() => {}))}
    order={open ? () => {} : null}
  />
);

const CLOSED: ShopSnapshot = { order: null, answer: null, making: false, failed: false };
/** An order that the counter made itself, in a world of its own. */
async function ordered(): Promise<ShopSnapshot> {
  const at = simulatedWorld({ startsAt: START });
  const counter = counterFor({ at, own: () => at, after: () => () => {} });
  await counter.order();
  return counter.getSnapshot();
}
const answered = (name: string, state: PaymentStatus['state'], { expired = false, shipped = false, button = true } = {}): State =>
  staged(name, ordered, (s) => {
    const answer = { state, expired };
    return <Shown s={{ ...s, answer, order: s.order && { ...s.order, shippedAt: shipped ? START : null } }} check={() => Promise.resolve(answer)} button={button} />;
  });

export const STATES: State[] = [
  { name: 'static', element: <Shown s={CLOSED} open={false} /> },
  { name: 'goods', element: <Shown s={CLOSED} /> },
  { name: 'failed', element: <Shown s={{ ...CLOSED, failed: true }} /> },
  staged('checking', ordered, (s) => <Shown s={s} />),
  answered('ready', 'open'),
  answered('part', 'part'),
  answered('arrived', 'arrived'),
  answered('paid', 'paid', { shipped: true }),
  answered('overpaid', 'overpaid', { shipped: true }),
  answered('expired', 'open', { expired: true }),
  answered('unread', 'unread'),
  staged('unreachable', ordered, (s) => <Shown s={s} check={() => Promise.reject(new Error('no answer'))} />),
  answered('shipped-before', 'paid', { shipped: true, button: false }),
];
