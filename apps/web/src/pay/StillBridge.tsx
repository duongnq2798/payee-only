import type { BridgeView } from '@payeeonly/session';
import { Tick } from '../kit/index.ts';
import { RouteStatus } from './texts.tsx';

/** The bridge that credits ZEC stands still. The payer can wait, or say that they want to pay all the same. */
export const StillBridge = ({ bridge, accept }: { bridge: Extract<BridgeView, { at: 'still' }>; accept: (accepted: boolean) => void }) => (
  <div>
    <p className="max-w-text text-small">
      {bridge.text} <RouteStatus />
    </p>
    <Tick checked={bridge.accepted} onChange={accept}>
      Pay all the same
    </Tick>
  </div>
);
