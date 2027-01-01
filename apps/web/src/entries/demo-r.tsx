import { SimulationBand } from '../demo/SimulationBand.tsx';
import { SimulationOffer } from '../demo/SimulationOffer.tsx';
import { SimulationSide } from '../demo/SimulationSide.tsx';
import { demoWorld } from '../demo/world.ts';
import { start } from '../ground/start.tsx';
import { World } from '../ground/world.tsx';
import { ReceiptPage } from '../receipt/ReceiptPage.tsx';

export const tree = (
  <World make={demoWorld}>
    <ReceiptPage name="demo/r" band={<SimulationBand page="demo/r" />} beside={(settled) => <SimulationSide page="demo/r" settled={settled} />} offer={<SimulationOffer page="demo/r" />} />
  </World>
);
start(tree);
