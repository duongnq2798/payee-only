import { SimulationBand } from '../demo/SimulationBand.tsx';
import { SimulationSide } from '../demo/SimulationSide.tsx';
import { demoWorld } from '../demo/world.ts';
import { start } from '../ground/start.tsx';
import { World } from '../ground/world.tsx';
import { NewPage } from '../payee/NewPage.tsx';

export const tree = (
  <World make={demoWorld}>
    <NewPage name="demo/new" band={<SimulationBand page="demo/new" />} beside={<SimulationSide page="demo/new" />} />
  </World>
);
start(tree);
