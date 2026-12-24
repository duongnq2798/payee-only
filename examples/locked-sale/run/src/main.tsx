// The real page: BNB Chain mainnet, the real route, the wallets of this browser. No simulation is in this build.
import { browserPorts } from '@payeeonly/session/browser';
import { payerPorts } from '@payeeonly/session/browser/payer';
import { sourcePorts } from '@payeeonly/session/browser/sources';
import { createPublicClient } from 'viem';
import { bsc } from 'viem/chains';
import { createRoot } from 'react-dom/client';
import { readTransport } from '../../../../apps/gate/src/rpc.ts';
import '../../../../apps/gate/src/style.css';
import { Guard, Page, type World } from './Page.tsx';

// One address: Noir Wallet answers http://localhost only, and the locks against a second payment belong to one origin.
const ONLY = 'http://localhost:5176';
const root = createRoot(document.getElementById('root') as HTMLElement);
if (location.origin !== ONLY) {
  root.render(<main><p className="err">This page works only at <a href={`${ONLY}/`}>{ONLY}/</a>. Nothing was started.</p></main>);
} else {
  const client = createPublicClient({ chain: bsc, transport: readTransport() });
  const world: World = { simulated: false, evidenceFlag: '', client, ports: { ...browserPorts(), bnb: client as unknown as World['ports']['bnb'], ...sourcePorts(), ...payerPorts() } };
  root.render(<Guard><Page world={world} /></Guard>);
}
