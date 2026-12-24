import { createPaySession, factsOf, type PaySession, type PaySnapshot, type Ports } from '@payeeonly/session';
import { Component, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from 'react';
import { formatUnits, isAddressEqual, type PublicClient } from 'viem';
import { TITLES, describe, isAction, type ActionId } from './actions.ts';
import { DEPLOYMENT, FACTORY, GRACE, SALE, plannedTerms, stageOf, type Facts, type Stage } from './chain.ts';
import { Pay } from './Pay.tsx';
import { createRun, type Run, type RunState } from './run.ts';

export interface World {
  /** Says what is real on this page. Every part of the page that spends something repeats it. */
  simulated: boolean;
  client: PublicClient;
  ports: Ports;
  /** What the evidence script is told besides the hashes; empty on the real page. */
  evidenceFlag: string;
}

const utc = (seconds: number): string => `${new Date(seconds * 1000).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
const usdt = (v: bigint): string => `${formatUnits(v, 18)} USDT`;
const ORDER: readonly Stage[] = ['no-factory', 'deploy-sale', 'deploy-item', 'approve', 'open', 'pay', 'hand-over', 'done'];

/** `?item=2`: the second collection of this seller, for another sale after a finished one. */
export function itemNumber(search: string): number | null {
  const text = new URLSearchParams(search).get('item') ?? '1';
  return /^[1-9]$/.test(text) ? Number(text) : null;
}

export function Page({ world }: { world: World }) {
  const n = itemNumber(location.search);
  return n === null ? <main><p className="err">The number after item= has to be 1 to 9. Nothing was started.</p></main> : <Sale world={world} n={n} />;
}

function Sale({ world, n }: { world: World; n: number }) {
  const { simulated, client, ports } = world;
  const run = useMemo(() => createRun({ simulated, client, evm: ports.evm, store: ports.store, tabs: ports.tabs, clock: ports.clock }, n), [world, n]);
  const s = useSyncExternalStore(run.subscribe, run.getSnapshot);
  useEffect(() => run.start(), [run]);
  const { facts } = s;
  const stage = facts && stageOf(facts);
  // The request of the open sale, or the one a sale opened today would have: its amount can be asked for before the item is locked.
  const request = facts && stage !== 'no-factory' && facts.saleThere && facts.itemThere ? factsOf(plannedTerms(facts, simulated), DEPLOYMENT, ports.page.origin) : null;
  const payer = usePayer(ports, request?.payLink ?? null);
  const closed = facts && request ? run.payProblem(facts, request.invoiceId) : 'The sale is not known yet.';
  const atWallet = s.busy === 'wallet' || payer?.s.walletBusy === true || payer?.s.pay.at === 'preparing';
  useEffect(() => {
    if (!atWallet) return;
    const ask = (e: BeforeUnloadEvent): void => e.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [atWallet]);

  return (
    <main data-stage={stage ?? 'unknown'} data-busy={s.busy ?? ''}>
      <h1>One sale through LockedSale</h1>
      <Real simulated={simulated} />
      <p className="muted">
        A contract hands an NFT over because its request was paid from shielded ZEC. Not audited. Seller, payer and buyer of this run are the same person, and the evidence says so. The 1.5 USDT go back to the wallet of the seller.
      </p>

      <section>
        <h2>1. The wallet of the seller (BNB Chain)</h2>
        <Wallet run={run} s={s} />
      </section>

      <section>
        <h2>2. The sale on BNB Chain</h2>
        {s.readError && <p className="err" id="read-error">BNB Chain could not be read: {s.readError}. Nothing is concluded. The page tries again by itself.</p>}
        {!facts && !s.readError && <p>{s.seller ? 'Reading BNB Chain.' : 'Connect the wallet first: the addresses of the run follow from the account.'}</p>}
        {facts && stage && <Steps run={run} s={s} facts={facts} stage={stage} simulated={simulated} quoted={payer?.s.quote.at === 'shown'} />}
        {s.note && <p id="note" className={s.note.good ? '' : 'err'}>{s.note.text}</p>}
      </section>

      <section>
        <h2>3. The payment from shielded ZEC</h2>
        <Real simulated={simulated} payment />
        {request && <p>Pay link of this sale, with exactly its terms (payee {request.terms.payee}, {usdt(request.terms.amount)}, expiry {utc(Number(request.terms.expiry))}):</p>}
        {request && <pre id="pay-link">{request.payLink}</pre>}
        {payer ? <Pay session={payer.session} s={payer.s} closed={closed} gate={() => run.mayPay(request?.invoiceId ?? '0x')} /> : <p className="muted">This part starts when the collection is deployed. The amount in ZEC can be asked for before the item is locked.</p>}
      </section>

      <section>
        <h2>4. The proof</h2>
        <Proof s={s} payer={payer?.s ?? null} stage={stage} flag={world.evidenceFlag} />
      </section>
    </main>
  );
}

const Real = ({ simulated, payment = false }: { simulated: boolean; payment?: boolean }) =>
  simulated ? (
    <p className={payment ? 'sim' : 'sim big'}>
      {payment ? 'SIMULATED payment: no ZEC exists here, and the wallet, the route and the Zcash data are made up.' : 'REHEARSAL. A local copy of BNB Chain on this computer. Nothing here is real, and nothing is sent to a real network.'}
    </p>
  ) : (
    <p className="banner">{payment ? 'REAL. The payment spends real ZEC and cannot be undone.' : 'REAL. BNB Chain mainnet, chain id 56. Every signature costs BNB. This page works on this computer only and holds no key.'}</p>
  );

function usePayer(ports: Ports, link: string | null): { session: PaySession; s: PaySnapshot } | null {
  const session = useMemo(() => (link === null ? null : createPaySession({ link, deployment: DEPLOYMENT, ports })), [ports, link]);
  const s = useSyncExternalStore(session?.subscribe ?? (() => () => {}), () => session?.getSnapshot() ?? null);
  useEffect(() => {
    session?.start();
    return () => session?.stop();
  }, [session]);
  return session && s ? { session, s } : null;
}

function Wallet({ run, s }: { run: Run; s: RunState }) {
  const other = s.account && s.seller && !isAddressEqual(s.account, s.seller);
  return (
    <>
      {s.wallets.length === 0 && <p className="err">No EVM wallet was found in this browser.</p>}
      {!s.account && s.wallets.map((w) => <button key={w.id} disabled={s.busy !== null} onClick={() => void run.connect(w.id)}>Connect {w.label}</button>)}
      {!s.account && <p className="muted">Take the wallet that holds the BNB. The wallet is put on BNB Chain (chain id 56). Any other chain is refused. Connecting sends nothing.</p>}
      {s.account && <p>Connected, chain id 56: <code>{s.account}</code></p>}
      {s.seller && !s.account && <p>This browser remembers a run of the seller <code>{s.seller}</code>.</p>}
      {other && (
        <p className="err" id="other-account">
          The run in this browser belongs to {s.seller}. Change to that account in the wallet, then reload.{' '}
          <button disabled={s.busy !== null} onClick={() => run.useConnected()}>Start a run of its own for the connected account</button>
        </p>
      )}
    </>
  );
}

function Steps({ run, s, facts, stage, simulated, quoted }: { run: Run; s: RunState; facts: Facts; stage: Stage; simulated: boolean; quoted: boolean }) {
  const [recipient, setRecipient] = useState('');
  const at = ORDER.indexOf(stage);
  const ready = s.account !== null && s.seller !== null && isAddressEqual(s.account, s.seller);
  const step = isAction(stage) ? stage : null;
  const state = (x: Stage): string => (stage === x ? 'now' : at > ORDER.indexOf(x) ? 'done' : 'later');
  const { sale } = facts;
  return (
    <>
      <table>
        <tbody>
          {ORDER.slice(1, 7).map((x) => (
            <tr key={x}>
              <td>{at === -1 ? '' : state(x)}</td>
              <td>{x === 'pay' ? 'The buyer pays in part 3' : TITLES[x as ActionId]}</td>
              <td>{x === 'pay' ? '' : (s.memory?.done[x as ActionId] ?? '')}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <pre>{[
        `factory     ${FACTORY} ${facts.factoryThere ? '(there)' : '(NOT there)'}`,
        `sale        ${SALE} ${facts.saleThere ? '(there)' : '(computed in advance)'}`,
        `collection  ${facts.item} ${facts.itemThere ? '(there)' : '(computed in advance)'}`,
        ...(facts.holder ? [`item 1 is with ${facts.holder}`] : []),
        ...(sale ? [`request     ${sale.id}`, `buyer       ${sale.recipient}`, `expiry      ${utc(Number(sale.terms.expiry))}`, `price       ${usdt(sale.terms.amount)}: ${usdt(sale.totalPaid)} settled, ${usdt(sale.pending)} waiting`] : []),
        `read at block ${facts.block}, ${utc(facts.now)}`,
      ].join('\n')}</pre>
      {stage === 'no-factory' && <p className="err">The factory is not on BNB Chain. It is deployed in Gate G1. Do that first. Nothing can be signed here.</p>}
      {stage === 'pay' && <p id="stage-text">The item is locked. Now the buyer pays, in part 3 below. {sale && sale.totalPaid + sale.pending > 0n && <b>A part of the price has arrived. The item is handed over only for the full price. The route never pays in parts, so look first where this money came from.</b>}</p>}
      {stage === 'expired' && sale && <p className="warn">The request expired and the full price is not there. Do not pay it any more. Money that was sent in time still counts when it arrives. The seller can take the item back after {utc(Number(sale.terms.expiry) + GRACE)}.</p>}
      {stage === 'done' && <p id="stage-text"><b>The sale is over: item 1 was handed over{simulated ? ', in this rehearsal' : ''}.</b> For another sale open this page with ?item= and the next number.</p>}
      {stage === 'lost' && <p className="err">The item is with {facts.holder}, and no sale of the last 60 days was found for it. Nothing can be signed here.</p>}

      {s.memory === null && <p className="err">What this browser stored about the run cannot be read. Nothing is signed from here. Do not clear it; have it looked at first.</p>}
      {s.memory?.waiting && <Waiting run={run} s={s} waiting={s.memory.waiting} />}
      {s.busy === 'estimate' && <p>Asking BNB Chain what this costs. No wallet is opened.</p>}
      {s.busy === 'wallet' && <p className="warn">Waiting for the wallet. Answer there and stay on this page.</p>}
      {s.busy === 'confirm' && <p>Sent. Waiting for BNB Chain.</p>}

      {step && s.memory && !s.memory.waiting && !s.preview && (
        <div>
          <p>{describe(step, facts, null)}</p>
          {step === 'open' && (
            <label>
              Buyer's address on BNB Chain, gets the item <input id="recipient" size={46} value={recipient} onChange={(e) => setRecipient(e.target.value)} />
            </label>
          )}
          {step === 'open' && !quoted && <p className="warn">First get the amount in ZEC in part 3: connect Noir Wallet there. When the route takes no payment now, the item should not be locked.</p>}
          <button id="prepare" disabled={!ready || s.busy !== null || (step === 'open' && !quoted)} onClick={() => void run.prepare(recipient)}>Prepare: {TITLES[step]}</button>
          {!ready && <span className="muted">Connect the wallet of the seller in part 1.</span>}
        </div>
      )}
      {s.preview && (
        <div id="preview">
          <h3>{TITLES[s.preview.action]}</h3>
          <p>{describe(s.preview.action, facts, s.preview.open?.recipient ?? null)}</p>
          <pre>{[
            `chain    56 (BNB Chain${simulated ? ', LOCAL COPY' : ' mainnet'}), checked again before the wallet is asked`,
            `from     ${facts.seller}`,
            `to       ${s.preview.call.to}`,
            'value    0 BNB',
            `data     ${(s.preview.call.data.length - 2) / 2} bytes, starts with ${s.preview.call.data.slice(0, 10)}`,
            ...(s.preview.action === 'deploy-sale' ? [`creates  ${SALE}`] : []),
            ...(s.preview.action === 'deploy-item' ? [`creates  ${facts.item}`] : []),
            ...(s.preview.open ? [`expiry   ${utc(Number(s.preview.open.terms.expiry))}`] : []),
            `gas      about ${s.preview.cost.gas}`,
            `cost     about ${s.preview.cost.bnb} BNB at the gas price of now, ${s.preview.cost.bnbAtOneGwei} BNB at 1 gwei`,
          ].join('\n')}</pre>
          {!s.preview.cost.enough && <p className="err">The account does not hold enough BNB for this.</p>}
          <button id="sign" disabled={!ready || s.busy !== null || !s.preview.cost.enough} onClick={() => void run.send()}>Open wallet to sign</button>
          <button onClick={() => run.leavePreview()}>Not now</button>
        </div>
      )}
    </>
  );
}

function Waiting({ run, s, waiting }: { run: Run; s: RunState; waiting: NonNullable<NonNullable<RunState['memory']>['waiting']> }) {
  const [sure, setSure] = useState(false);
  if (s.busy !== null) return null;
  return (
    <div className="warn" id="waiting">
      <p>
        {waiting.hash
          ? `"${TITLES[waiting.action]}" was sent: ${waiting.hash}. It is not confirmed yet. Do not send it again.`
          : `The wallet was asked for "${TITLES[waiting.action]}" at ${new Date(waiting.at).toLocaleString()}, and this page did not hear the answer. Look at the history of the wallet. If a window of the wallet is still open, decline it there.`}
      </p>
      <button onClick={() => void run.lookAgain()}>Look again</button>
      <label className="check">
        <input type="checkbox" checked={sure} onChange={(e) => setSure(e.target.checked)} />
        <span>The history of the wallet shows no transaction for this step, or shows it as cancelled, dropped or failed.</span>
      </label>
      <button disabled={!sure} onClick={() => run.forgetWaiting()}>Forget it, so that the step can be prepared again</button>
      <p className="muted">If the answer is wrong, a second transaction fails and costs its gas, nothing else.</p>
    </div>
  );
}

function Proof({ s, payer, stage, flag }: { s: RunState; payer: PaySnapshot | null; stage: Stage | null; flag: string }) {
  if (stage !== 'done') return <p className="muted">After the handover this part shows one command. It reads everything back from public data and writes the evidence file.</p>;
  const link = payer?.pay.at === 'sent' ? payer.pay.receiptLink : '<receipt link>';
  const hash = (a: ActionId): string => s.memory?.done[a] ?? '<hash from the wallet history>';
  const parts = [`--receipt '${link}'`, `--open ${hash('open')}`, `--hand-over ${hash('hand-over')}`];
  const given = (flag: string, a: ActionId): void => void (s.memory?.done[a] && parts.push(`${flag} ${s.memory.done[a]}`));
  given('--deploy-sale', 'deploy-sale');
  given('--deploy-item', 'deploy-item');
  return (
    <>
      <p>Copy this command and run it in the project folder. It sends nothing.</p>
      <pre id="command">{`pnpm --filter @payeeonly/example-locked-sale evidence ${flag}${parts.join(' ')}`}</pre>
    </>
  );
}

/** A fault in the page must not look like a lost payment. */
export class Guard extends Component<{ children: ReactNode }, { error: string | null }> {
  override state = { error: null as string | null };
  static getDerivedStateFromError(e: unknown) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
  override render() {
    if (this.state.error === null) return this.props.children;
    return (
      <main>
        <h1>The page stopped</h1>
        <p className="err">{this.state.error}</p>
        <p className="warn">Do not pay or sign anything again before you have looked at the history of both wallets. Everything is still on the chain and in this browser. Reload the page.</p>
        <button onClick={() => location.reload()}>Reload</button>
      </main>
    );
  }
}
