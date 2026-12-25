// What the stage can show, for /_states#demo/<name>: its band, and what stands beside the sheet of a page. The stage made the
// snapshots itself (stages.ts). The sheet here only takes the room of the real one.
import { Beside, Body, Sheet } from '../kit/index.ts';
import type { PageName } from '../pages.ts';
import { PageFrame } from '../shared/index.ts';
import { once, staged, type State } from '../shared/staged.tsx';
import { BandScreen } from './SimulationBand.tsx';
import { OfferScreen } from './SimulationOffer.tsx';
import { SideScreen } from './SimulationSide.tsx';
import type { StageSnapshot } from './stage.ts';
import { others, payments } from './stages.ts';
import { bandOf, offerOf, sideOf } from './view.ts';

const Around = ({ page, s, offers = false }: { page: PageName; s: StageSnapshot | null; offers?: boolean }) => (
  <PageFrame name={page} band={<BandScreen view={bandOf(page, s)} holdTime={() => {}} />}>
    <Beside text={<SideScreen view={sideOf(page, s)} actions={null} />}>
      <Sheet level={1} title="The sheet of the page">
        <Body view="room">{offers ? <OfferScreen offer={offerOf(page, s)} off={false} example={() => {}} /> : 'The stage stands around it.'}</Body>
      </Sheet>
    </Beside>
  </PageFrame>
);

const paying = once(payments);
const otherPages = once(others);
const state = (name: string, make: () => Promise<StageSnapshot>, offers = false): State => staged(name, make, (s) => <Around page={s.page} s={s} offers={offers} />);

export const STATES: State[] = [
  { name: 'new-static', element: <Around page="demo/new" s={null} /> },
  { name: 'pay-static', element: <Around page="demo/pay" s={null} /> },
  { name: 'requests-static', element: <Around page="demo/requests" s={null} /> },
  { name: 'r-static', element: <Around page="demo/r" s={null} /> },
  state('new-nothing-yet', async () => (await otherPages()).new),
  state('requests-empty', async () => (await otherPages()).requests, true),
  state('requests-making', async () => ({ ...(await otherPages()).requests, making: true }), true),
  state('requests-failed', async () => ({ ...(await otherPages()).requests, failed: true }), true),
  state('requests-settle', async () => (await otherPages()).settle),
  state('r-empty', async () => (await otherPages()).r, true),
  ...(['open', 'connect', 'asked', 'declining', 'running', 'stopped', 'switched', 'arrived', 'lost', 'unmined'] as const).map((name) => state(`pay-${name}`, async () => (await paying())[name])),
];
