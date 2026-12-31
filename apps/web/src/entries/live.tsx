import { receiptPorts } from '@payeeonly/session/browser/receipt';
import { realWorld } from '../ground/real.ts';
import { start } from '../ground/start.tsx';
import { World } from '../ground/world.tsx';
import { LivePage } from '../live/LivePage.tsx';

export const tree = (
  <World make={() => realWorld(receiptPorts())}>
    <LivePage name="live" />
  </World>
);
start(tree);
