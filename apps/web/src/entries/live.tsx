import { sourcePorts } from '@payeeonly/session/browser/sources';
import { realWorld } from '../ground/real.ts';
import { start } from '../ground/start.tsx';
import { World } from '../ground/world.tsx';
import { LivePage } from '../live/LivePage.tsx';

export const tree = (
  <World make={() => realWorld(sourcePorts())}>
    <LivePage name="live" />
  </World>
);
start(tree);
