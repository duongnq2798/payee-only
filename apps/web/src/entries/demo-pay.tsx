import { SimulationBand } from '../demo/SimulationBand.tsx';
import { SimulationSide } from '../demo/SimulationSide.tsx';
import { demoWorld } from '../demo/world.ts';
import { start } from '../ground/start.tsx';
import { World } from '../ground/world.tsx';
import { PayPage } from '../pay/PayPage.tsx';

export const tree = (
  <World make={demoWorld}>
    <PayPage name="demo/pay" finder={() => import('../shared/finder.ts')} band={<SimulationBand page="demo/pay" />} beside={<SimulationSide page="demo/pay" />} />
  </World>
);
start(tree);
