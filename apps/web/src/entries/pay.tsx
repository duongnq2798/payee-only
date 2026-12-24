import { payerPorts } from '@payeeonly/session/browser/payer';
import { sourcePorts } from '@payeeonly/session/browser/sources';
import { realWorld } from '../ground/real.ts';
import { start } from '../ground/start.tsx';
import { World } from '../ground/world.tsx';
import { PayPage } from '../pay/PayPage.tsx';

export const tree = (
  <World make={() => realWorld({ ...sourcePorts(), ...payerPorts() })}>
    <PayPage name="pay" />
  </World>
);
start(tree);
