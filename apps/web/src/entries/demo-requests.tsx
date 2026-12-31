import { SimulationBand } from '../demo/SimulationBand.tsx';
import { SimulationOffer } from '../demo/SimulationOffer.tsx';
import { SimulationSide } from '../demo/SimulationSide.tsx';
import { demoWorld } from '../demo/world.ts';
import { start } from '../ground/start.tsx';
import { World } from '../ground/world.tsx';
import { RequestsPage } from '../payee/RequestsPage.tsx';

export const tree = (
  <World make={demoWorld}>
    <RequestsPage name="demo/requests" finder={() => import('../shared/finder.ts')} band={<SimulationBand page="demo/requests" />} beside={<SimulationSide page="demo/requests" />} offer={<SimulationOffer page="demo/requests" />} />
  </World>
);
start(tree);
