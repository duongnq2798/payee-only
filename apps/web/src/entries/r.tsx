import { receiptPorts } from '@payeeonly/session/browser/receipt';
import { realWorld } from '../ground/real.ts';
import { start } from '../ground/start.tsx';
import { World } from '../ground/world.tsx';
import { ReceiptPage } from '../receipt/ReceiptPage.tsx';

export const tree = (
  <World make={() => realWorld(receiptPorts())}>
    <ReceiptPage name="r" loadProof={() => import('@zecpay/core/zcash-block').then((m) => m.proveMined)} />
  </World>
);
start(tree);
