// The seller's side of one run: reads the chain, prepares one transaction at a time, asks the wallet once per press.
// It holds the rules; the page only draws its state. The payment is not here: packages/session does it.
import { createLive, errorText, type Clock, type EvmWalletInfo, type EvmWallets, type Store, type TabLocks } from '@payeeonly/session';
import type { Terms } from '@zecpay/core';
import { isAddressEqual, type Address, type Hex, type PublicClient } from 'viem';
import { TxFailed, confirmTx, errorText as gateText, evmWalletCode } from '../../../../apps/gate/src/guards.ts';
import { Refused, TITLES, callFor, costOf, isAction, isDone, type ActionId, type Cost } from './actions.ts';
import { SALE, itemAddress, nextExpiry, plannedTerms, readFacts, recipientProblem, stageOf, type Call, type Facts } from './chain.ts';
import { keepSeller, memoryKey, readMemory, sellerOf, writeMemory, type Memory } from './memory.ts';

export interface RunWorld {
  simulated: boolean;
  client: PublicClient;
  evm: EvmWallets;
  store: Store;
  tabs: TabLocks;
  clock: Clock;
}
export interface Preview {
  action: ActionId;
  call: Call;
  cost: Cost;
  open: { terms: Terms; recipient: Address } | null;
}
export interface RunState {
  wallets: EvmWalletInfo[];
  /** The account that the wallet named in this page load. */
  account: Address | null;
  /** The account of the run: the stored one, else the connected one. */
  seller: Address | null;
  facts: Facts | null;
  readError: string | null;
  /** Null: what is stored cannot be read, and no wallet is asked. */
  memory: Memory | null;
  preview: Preview | null;
  busy: null | 'connect' | 'estimate' | 'wallet' | 'confirm';
  note: { good: boolean; text: string } | null;
}

const LOCK = 'lockedsale.wallet';
const words = (e: unknown): string => (e instanceof Refused ? e.message : errorText(e));

export function createRun(w: RunWorld, n: number) {
  const stored = ((): Address | null => {
    try {
      const s = sellerOf(w.store, w.simulated);
      return s !== null && /^0x[0-9a-fA-F]{40}$/.test(s) ? (s as Address) : null;
    } catch {
      return null;
    }
  })();
  const keyOf = (seller: Address): string => memoryKey(w.simulated, itemAddress(seller, n));
  const memoryOf = (seller: Address | null): Memory | null => (seller ? readMemory(w.store, keyOf(seller)) : { v: 1, done: {}, waiting: null });
  const live = createLive<RunState>({ wallets: w.evm.list(), account: null, seller: stored, facts: null, readError: null, memory: memoryOf(stored), preview: null, busy: null, note: null });
  let picked: string | null = null;
  /** The block of the last transaction this page saw mined. An answer of a node that has not seen it is not used. */
  let atLeast = 0n;
  /** The block in which this page first saw a sale open. */
  const openSeen = new Map<Hex, bigint>();
  const say = (text: string, good = false): void => live.set({ note: { good, text } });

  function remember(change: (m: Memory) => Memory): boolean {
    const { seller } = live.get();
    if (!seller) return false;
    const now = readMemory(w.store, keyOf(seller));
    if (now === null) {
      live.set({ memory: null });
      return false;
    }
    const next = change(now);
    try {
      writeMemory(w.store, keyOf(seller), next);
    } catch {
      return false;
    }
    live.set({ memory: next });
    return true;
  }

  async function refresh(): Promise<Facts | null> {
    const { seller } = live.get();
    if (!seller) return null;
    try {
      const read = (): Promise<Facts> => readFacts(w.client, { seller, n, simulated: w.simulated });
      let facts = await read();
      // Public nodes stand a few blocks apart.
      for (let i = 0; i < 4 && facts.block < atLeast; i++) {
        await new Promise<void>((go) => void w.clock.after(1000, go));
        facts = await read();
      }
      if (live.get().seller !== seller) return null;
      if (facts.block < atLeast) throw new Refused('the node that answered has not seen the last transaction yet');
      if (facts.sale?.open && !openSeen.has(facts.sale.id)) openSeen.set(facts.sale.id, facts.block);
      const memory = readMemory(w.store, keyOf(seller));
      live.set({ facts, readError: null, memory });
      // The wallet was asked, this page never heard the hash, and the chain shows that the step is done.
      const waiting = memory?.waiting;
      if (waiting && waiting.hash === null && live.get().busy === null && isDone(waiting.action, facts)) {
        remember((m) => ({ ...m, waiting: null }));
        say(`"${TITLES[waiting.action]}" is done on BNB Chain. This page did not hear its transaction hash. You find it in the history of your wallet; the evidence script needs it.`);
      }
      return facts;
    } catch (e) {
      if (live.get().seller === seller) live.set({ readError: words(e) });
      return null;
    }
  }

  async function busy(what: NonNullable<RunState['busy']>, work: () => Promise<void>): Promise<void> {
    if (live.get().busy !== null) return;
    live.set({ busy: what, note: null });
    try {
      await work();
    } catch (e) {
      say(words(e));
    } finally {
      live.set({ busy: null });
    }
  }

  async function follow(action: ActionId, hash: Hex): Promise<void> {
    live.set({ busy: 'confirm' });
    try {
      const mined = (await confirmTx((a) => w.client.waitForTransactionReceipt(a), hash)) as { transactionHash: Hex; blockNumber: bigint };
      if (mined.blockNumber > atLeast) atLeast = mined.blockNumber;
      const kept = remember((m) => ({ ...m, done: { ...m.done, [action]: mined.transactionHash }, waiting: null }));
      say(`${TITLES[action]}: done, transaction ${mined.transactionHash}.${kept ? '' : ' This browser could not store the hash: copy it now.'}`, true);
    } catch (e) {
      if (e instanceof TxFailed && e.over) remember((m) => ({ ...m, waiting: null }));
      say(gateText(e));
    }
    await refresh();
  }

  const run = {
    getSnapshot: live.get,
    subscribe: live.subscribe,
    refresh,

    start(): () => void {
      const stopWallets = w.evm.onChange(() => live.set({ wallets: w.evm.list() }));
      const stopStore = w.store.onChange(() => live.set({ memory: memoryOf(live.get().seller) }));
      live.set({ wallets: w.evm.list() });
      let stopped = false;
      let cancel = (): void => {};
      const round = async (): Promise<void> => {
        if (live.get().busy === null) await refresh();
        if (!stopped) cancel = w.clock.after(5000, () => void round());
      };
      void round();
      const waiting = live.get().memory?.waiting;
      // A reload never sends: it looks for the transaction that was sent.
      if (waiting?.hash) void busy('confirm', () => follow(waiting.action, waiting.hash as Hex));
      return () => {
        stopped = true;
        cancel();
        stopWallets();
        stopStore();
      };
    },

    connect: (id: string) =>
      busy('connect', async () => {
        const account = await w.evm.prepare(id);
        picked = id;
        const seller = live.get().seller ?? account;
        if (live.get().seller === null) keepSeller(w.store, w.simulated, account);
        live.set({ account, seller, preview: null, memory: memoryOf(seller) });
        await refresh();
      }),

    /** The run of the account that is connected now. What is known of the other one stays stored. */
    useConnected(): void {
      const { account, busy: b } = live.get();
      if (!account || b !== null) return;
      keepSeller(w.store, w.simulated, account);
      atLeast = 0n;
      live.set({ seller: account, facts: null, preview: null, note: null, memory: memoryOf(account) });
      void refresh();
    },

    /** Checks and prices the step the chain is at. Opens no wallet. */
    prepare: (recipientText: string | null) =>
      busy('estimate', async () => {
        const { account, seller, memory } = live.get();
        if (!account || !seller || !isAddressEqual(account, seller)) throw new Refused('Connect the wallet of the seller first.');
        if (memory === null || memory.waiting) throw new Refused('A wallet request is still open. Settle that first.');
        const facts = await refresh();
        if (!facts) throw new Refused('BNB Chain could not be read. Nothing was sent.');
        const action = stageOf(facts);
        if (!isAction(action)) throw new Refused('There is no transaction to send at this step.');
        let open: Preview['open'] = null;
        if (action === 'open') {
          const recipient = (recipientText ?? '').trim();
          const known = recipientProblem(recipient, facts, undefined);
          if (known) throw new Refused(known);
          const code = await w.client.getCode({ address: recipient as Address });
          const problem = recipientProblem(recipient, facts, code);
          if (problem) throw new Refused(problem);
          open = { recipient: recipient as Address, terms: plannedTerms(facts, w.simulated) };
        }
        const call = callFor(action, facts, n, open);
        if (!call) throw new Refused('The chain moved on. Look again.');
        const cost = await costOf(w.client, account, call);
        live.set({ preview: { action, call, cost, open } });
      }),

    leavePreview: (): void => {
      if (live.get().busy === null) live.set({ preview: null });
    },

    /** One press, one wallet window. */
    send: () =>
      busy('wallet', async () => {
        const { preview, account } = live.get();
        if (!preview || !account || picked === null) return;
        const id = picked;
        live.set({ preview: null });
        const out = await w.tabs.run(LOCK, async (): Promise<Hex | null> => {
          const facts = await refresh();
          if (!facts) throw new Refused('BNB Chain could not be read. Nothing was sent.');
          const call = callFor(preview.action, facts, n, preview.open);
          if (!call || call.to !== preview.call.to || call.data !== preview.call.data) throw new Refused('This step is no longer the next one on BNB Chain. Nothing was sent.');
          if (preview.open && preview.open.terms.expiry !== BigInt(nextExpiry(facts.now))) throw new Refused('A new day began, so the expiry is another one. Nothing was sent. Prepare the step again.');
          if (live.get().memory?.waiting !== null) throw new Refused('A wallet request of this run is still open, perhaps in another tab. Nothing was sent.');
          if (!remember((m) => ({ ...m, waiting: { action: preview.action, at: w.clock.now(), hash: null } }))) throw new Refused('This browser could not store the step. The wallet was not asked, nothing was sent.');
          let asked = false;
          try {
            const hash = await w.evm.send({ id, account, tx: call, asked: () => void (asked = true) });
            if (!remember((m) => ({ ...m, waiting: { action: preview.action, at: w.clock.now(), hash } }))) say(`Sent: ${hash}. This browser could not store the hash: copy it now.`);
            return hash;
          } catch (e) {
            const declined = evmWalletCode(e) === 4001;
            if (declined || !asked) remember((m) => ({ ...m, waiting: null }));
            if (declined) throw new Refused('You declined in the wallet. Nothing was sent.');
            if (!asked) throw e;
            throw new Refused(`The wallet was asked and gave no transaction hash (${words(e)}). It may have sent the transaction all the same. Look at its history.`);
          }
        });
        if (!out.held) throw new Refused('Another tab of this page is at the wallet. Nothing was sent.');
        if (out.value) await follow(preview.action, out.value);
      }),

    /** Looks again for a transaction that was sent. */
    lookAgain: () =>
      busy('confirm', async () => {
        const waiting = live.get().memory?.waiting;
        if (waiting?.hash) await follow(waiting.action, waiting.hash);
        else await refresh();
      }),

    /** The owner saw in the wallet that nothing went out. What a wrong answer costs is the gas of a transaction that fails. */
    forgetWaiting(): void {
      if (live.get().busy !== null) return;
      if (remember((m) => ({ ...m, waiting: null }))) live.set({ note: null });
    },

    /** Null when the buyer may pay this request now: read anew, and only for a sale that can no longer be undone. */
    async mayPay(id: Hex): Promise<string | null> {
      const facts = await refresh();
      if (!facts) return 'BNB Chain could not be read, so it is not known whether the item is locked. Nothing was sent. Try again.';
      return payProblem(facts, id, openSeen.get(id));
    },
    payProblem: (facts: Facts, id: Hex): string | null => payProblem(facts, id, openSeen.get(id)),
  };
  return run;
}
export type Run = ReturnType<typeof createRun>;

/** Why the request must not be paid now. Money that comes before the sale is open releases nothing. */
export function payProblem(facts: Facts, id: Hex, seenAt: bigint | undefined): string | null {
  const stage = stageOf(facts);
  if (stage === 'no-factory') return 'The factory is not on BNB Chain yet.';
  if (['deploy-sale', 'deploy-item', 'approve', 'open'].includes(stage)) return `The item is not locked in the sale contract ${SALE} yet. A payment made now would release nothing.`;
  if (stage === 'hand-over') return 'The full price is already there.';
  if (stage !== 'pay') return 'This sale takes no payment any more.';
  if (facts.sale?.id !== id) return 'The sale on BNB Chain has another request. Reload the page.';
  if (seenAt === undefined || facts.finalized < seenAt) return 'The sale is open. Waiting until BNB Chain calls its block final.';
  return null;
}
