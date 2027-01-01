import { SimulationBand } from '../demo/SimulationBand.tsx';
import { SimulationSide } from '../demo/SimulationSide.tsx';
import { demoWorld } from '../demo/world.ts';
import { start } from '../ground/start.tsx';
import { World } from '../ground/world.tsx';
import { ShopPage } from '../shop/ShopPage.tsx';

export const tree = (
  <World make={demoWorld}>
    <ShopPage name="demo/shop" band={<SimulationBand page="demo/shop" />} beside={<SimulationSide page="demo/shop" />} />
  </World>
);
start(tree);
