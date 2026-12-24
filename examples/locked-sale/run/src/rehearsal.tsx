// The rehearsal: a local copy of BNB Chain (anvil) and the labelled simulation of packages/session for everything on the
// Zcash side. Only run/scripts/rehearse.ts builds and serves it. It refuses every wallet but the one of that script.
import { browserPorts } from '@payeeonly/session/browser';
import { browserClock, browserPage, browserStore, browserTabs } from '@payeeonly/session/page';
import { createSimulation } from '@payeeonly/session/sim';
import { createPublicClient, http } from 'viem';
import { bsc } from 'viem/chains';
import { createRoot } from 'react-dom/client';
import '../../../../apps/gate/src/style.css';
import { DEPLOYMENT } from './chain.ts';
import { Guard, Page, type World } from './Page.tsx';

const REHEARSAL_WALLET = '(rehearsal.invalid)';
const root = createRoot(document.getElementById('root') as HTMLElement);
const port = new URLSearchParams(location.search).get('node') ?? '';

async function start(): Promise<void> {
  if (!/^\d{4,5}$/.test(port)) throw new Error('no local node named');
  const client = createPublicClient({ chain: bsc, transport: http(`http://127.0.0.1:${port}`) });
  const version: unknown = await client.request({ method: 'web3_clientVersion' });
  if (typeof version !== 'string' || !version.startsWith('anvil/')) throw new Error('the node is not anvil');
  const clock = browserClock(window);
  const sim = createSimulation({ deployment: DEPLOYMENT, clock, store: browserStore(window), page: browserPage(window), tabs: browserTabs(window), speed: 60 });
  const { evm } = browserPorts();
  const mine = () => evm.list().filter((w) => w.label.endsWith(REHEARSAL_WALLET));
  const only = (id: string): void => {
    if (!mine().some((w) => w.id === id)) throw new Error('a rehearsal opens no real wallet');
  };
  Object.assign(window, { rehearsal: sim.control });
  const world: World = {
    simulated: true,
    evidenceFlag: `--rehearsal ${port} --arrival '<hash of the simulated arrival>' `,
    client,
    ports: {
      ...sim.ports,
      bnb: client as unknown as World['ports']['bnb'],
      evm: {
        list: mine,
        onChange: (l) => evm.onChange(l),
        prepare: async (id) => (only(id), evm.prepare(id)),
        send: async (a) => (only(a.id), evm.send(a)),
      },
    },
  };
  root.render(<Guard><Page world={world} /></Guard>);
}
start().catch((e: unknown) => root.render(<main><p className="sim big">REHEARSAL. Not started: {e instanceof Error ? e.message : 'unknown'}.</p></main>));
