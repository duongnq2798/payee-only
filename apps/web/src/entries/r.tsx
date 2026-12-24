import { sourcePorts } from '@payeeonly/session/browser/sources';
import { realWorld } from '../ground/real.ts';
import { start } from '../ground/start.tsx';
import { World } from '../ground/world.tsx';
import { ReceiptPage } from '../receipt/ReceiptPage.tsx';

export const tree = (
  <World make={() => realWorld(sourcePorts())}>
    <ReceiptPage name="r" />
  </World>
);
start(tree);
