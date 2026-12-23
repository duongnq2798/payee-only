// Settling: moves what waits at invoice addresses to their payees, with the EVM wallet of whoever presses the button.
// Nothing here chooses a destination: the contract sends to the payee of the terms and to nobody else.
import { MULTICALL3, invoiceFactoryAbi, invoiceId, invoiceSettledEvent, toContractTerms, type Terms } from '@zecpay/core';
import { decodeEventLog, encodeFunctionData, multicall3Abi, type Hex } from 'viem';
import { LIMITS, type Deployment } from '../config.js';
import { readInvoices } from '../invoices.js';
import { createLive } from '../live.js';
import type { EvmTx, EvmWalletInfo, Ports, Stop } from '../ports.js';
import { AppError, TxFailed, confirmTx, evmWalletCode, evmWalletReason, type ReceiptLike } from '../rules.js';
import type { Note, RequestFacts, SettleSession, SettleSnapshot, SettleView, SettledInvoice } from '../types.js';
import { SETTLE } from './texts.js';

const idle = (notice: Note | null): SettleView => ({ at: 'idle', notice });
const underWay = (v: SettleView): boolean => v.at === 'preparing' || v.at === 'wallet' || v.at === 'confirming';

/** What the InvoiceSettled events of the pinned factory in this receipt say about one invoice. */
function settledIn(logs: readonly unknown[], factory: string, id: Hex): { swept: bigint; totalPaid: bigint } | null {
  let swept = 0n;
  let totalPaid: bigint | null = null;
  for (const raw of logs) {
    const log = raw as { address?: unknown; topics?: unknown; data?: unknown } | null;
    if (typeof log?.address !== 'string' || log.address.toLowerCase() !== factory.toLowerCase()) continue;
    try {
      const { args } = decodeEventLog({ abi: [invoiceSettledEvent], topics: log.topics as [Hex, ...Hex[]], data: log.data as Hex, strict: true });
      if (args.invoiceId !== id) continue;
      swept += args.amountSwept;
      totalPaid = args.totalPaid;
    } catch {
      // Another event of the factory.
    }
  }
  return totalPaid === null ? null : { swept, totalPaid };
}

function settleTx(factory: Deployment['factory'], terms: readonly Terms[]): EvmTx {
  const calls = terms.map((t) => ({
    target: factory,
    allowFailure: true,
    callData: encodeFunctionData({ abi: invoiceFactoryAbi, functionName: 'settle', args: [toContractTerms(t)] }),
  }));
  const only = calls.length === 1 ? calls[0] : undefined;
  return only ? { to: factory, data: only.callData } : { to: MULTICALL3, data: encodeFunctionData({ abi: multicall3Abi, functionName: 'aggregate3', args: [calls] }) };
}

/** One settle, from its press to its end. `reset()` and the next press leave it: from then on it shows and asks nothing. */
interface Attempt {
  goesOn(): boolean;
  show(v: SettleView, settling?: Hex[]): void;
  /** The wallet is about to be asked for the transaction that settles these. Throws when this attempt was left: then nothing is asked. */
  asked(invoices: Hex[]): void;
  answered(): void;
}

export function createSettleSession({ deployment, ports }: { deployment: Deployment; ports: Pick<Ports, 'simulated' | 'bnb' | 'clock' | 'evm'> }): SettleSession {
  const { factory } = deployment;
  let chosen: string | null = null;
  const pickedOf = (wallets: EvmWalletInfo[]): string | null =>
    wallets.some((w) => w.id === chosen) ? chosen : wallets.length === 1 ? (wallets[0]?.id ?? null) : null;
  const live = createLive<SettleSnapshot>({ simulated: ports.simulated, wallets: ports.evm.list(), picked: null, settle: idle(null), settling: [] }, (s) => ({ picked: pickedOf(s.wallets) }));
  const show = (settle: SettleView, settling?: Hex[]): void => live.set({ settle, ...(settle.at === 'idle' ? { settling: [] } : settling ? { settling } : {}) });
  let stopWallets: Stop | null = null;

  let presses = 0;
  /** `silent` runs when the wallet has not answered for too long. The attempt goes on: a late answer still counts. */
  function newAttempt(silent: () => void): Attempt {
    const mine = ++presses;
    let cancel: Stop = () => {};
    const me: Attempt = {
      goesOn: () => mine === presses,
      show(v, settling) {
        if (me.goesOn()) show(v, settling);
      },
      asked(invoices) {
        if (!me.goesOn()) throw new AppError('this settle was left before the wallet was asked');
        me.show({ at: 'wallet', askedAt: ports.clock.now() }, invoices);
        cancel = ports.clock.after(LIMITS.walletOverdueMs, () => {
          me.show({ at: 'unclear', text: SETTLE.silent, hash: null });
          silent();
        });
      },
      answered: () => cancel(),
    };
    return me;
  }

  /** From the press to the end of the attempt. Every step before `asked` ends as "nothing was sent". */
  async function run(requests: readonly RequestFacts[], me: Attempt): Promise<SettleView> {
    const { picked, wallets } = live.get();
    // By the id the pinned factory gives these terms; the same request twice is one invoice.
    const wanted = new Map(requests.map((r) => [invoiceId(r.terms, factory), r.terms]));
    if (wanted.size === 0) return idle(SETTLE.nothingWaiting);
    if (wanted.size > LIMITS.settleBatchMax) return idle(SETTLE.tooMany(LIMITS.settleBatchMax));
    if (picked === null) return idle(wallets.length === 0 ? SETTLE.noWallet : SETTLE.pickWallet);

    const reads = await readInvoices(ports, deployment, [...wanted.values()]);
    const waiting = [...wanted].filter((_, i) => (reads[i]?.state?.pending ?? 0n) > 0n);
    if (waiting.length === 0) {
      const unread = reads.find((r) => r.error !== null);
      return idle(unread?.error ? SETTLE.chainUnread(unread.error) : SETTLE.nothingWaiting);
    }

    let asked = false;
    let hash: Hex;
    try {
      const account = await ports.evm.prepare(picked);
      // Left while the wallet was asked for its account. What this returns is not shown.
      if (!me.goesOn()) return idle(null);
      hash = await ports.evm.send({
        id: picked,
        account,
        tx: settleTx(factory, waiting.map(([, terms]) => terms)),
        asked: () => {
          me.asked(waiting.map(([id]) => id));
          asked = true;
        },
      });
    } catch (e) {
      if (evmWalletCode(e) === 4001) return idle(SETTLE.declined);
      const why = evmWalletReason(e);
      return asked ? { at: 'unclear', text: SETTLE.noHash(why), hash: null } : idle(SETTLE.notSent(why));
    } finally {
      me.answered();
    }

    me.show({ at: 'confirming', hash });
    let mined: ReceiptLike | null = null;
    try {
      const receipt = await confirmTx(async (a) => (mined = await ports.bnb.waitForTransactionReceipt(a)), hash);
      // The mined hash is another one after a change of the price. It is taken only when it is a hash.
      return { at: 'done', hash: /^0x[0-9a-f]{64}$/.test(receipt.transactionHash) ? receipt.transactionHash : hash, results: await resultsOf(receipt, wanted) };
    } catch (e) {
      if (!(e instanceof TxFailed && e.over)) return { at: 'unclear', text: SETTLE.unconfirmed(hash), hash };
      return idle(await afterFailure(waiting.map(([, terms]) => terms), (mined as ReceiptLike | null)?.status === 'reverted'));
    }
  }

  /** One result per invoice asked for. What this transaction did not move is read again, for its total only. */
  async function resultsOf(receipt: ReceiptLike, wanted: ReadonlyMap<Hex, Terms>): Promise<SettledInvoice[]> {
    const events = new Map([...wanted.keys()].map((id) => [id, settledIn(receipt.logs, factory, id)]));
    const missed = [...wanted].filter(([id]) => events.get(id) === null);
    const reads = await readInvoices(ports, deployment, missed.map(([, terms]) => terms));
    const totals = new Map(missed.map(([id], i) => [id, reads[i]?.state?.totalPaid ?? null]));
    return [...events].map(([id, e]) => ({ invoiceId: id, swept: e?.swept ?? null, totalPaid: e?.totalPaid ?? totals.get(id) ?? null }));
  }

  /** The transaction is over and did not settle. Someone else may have settled in the meantime: BNB Chain says. */
  async function afterFailure(terms: readonly Terms[], reverted: boolean): Promise<Note> {
    const now = await readInvoices(ports, deployment, terms);
    if (now.some((r) => (r.state?.pending ?? 0n) > 0n)) return SETTLE.stillWaiting(reverted);
    return now.every((r) => r.state !== null) ? SETTLE.settledBefore(reverted) : SETTLE.stateUnread(reverted);
  }

  return {
    getSnapshot: live.get,
    subscribe: live.subscribe,
    start() {
      if (stopWallets !== null) return;
      stopWallets = ports.evm.onChange(() => live.set({ wallets: ports.evm.list() }));
      live.set({ wallets: ports.evm.list() });
    },
    stop() {
      stopWallets?.();
      stopWallets = null;
    },
    pick(walletId) {
      chosen = walletId;
      live.set({ wallets: ports.evm.list() });
    },
    async settle(requests) {
      // The view is the lock, and it is set before anything is awaited: a second press finds it.
      if (underWay(live.get().settle)) return;
      let silent = (): void => {};
      const silence = new Promise<void>((r) => (silent = r));
      const me = newAttempt(() => silent());
      me.show({ at: 'preparing' }, [...new Set(requests.map((r) => invoiceId(r.terms, factory)))]);
      const ended = run(requests, me)
        .catch((e: unknown) => idle(SETTLE.notSent(evmWalletReason(e))))
        .then(me.show);
      await Promise.race([ended, silence]);
    },
    reset() {
      const { at } = live.get().settle;
      if (at === 'wallet' || at === 'confirming') return;
      presses++;
      show(idle(null));
    },
  };
}
