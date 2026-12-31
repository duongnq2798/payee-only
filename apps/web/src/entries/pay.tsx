import { payPorts } from '@payeeonly/session/browser/pay';
import { worldWith } from '../ground/real.ts';
import { start } from '../ground/start.tsx';
import { World } from '../ground/world.tsx';
import { PayPage } from '../pay/PayPage.tsx';

export const tree = (
  <World make={() => worldWith(payPorts())}>
    <PayPage name="pay" finder={() => import('../shared/finder.real.ts')} />
  </World>
);
start(tree);
