// The desk between the simulated wallets and the person: a question to a wallet lies here until the person approves or
// declines it. The wallets behind it answer with the words of the real ones (packages/session/src/sim/wallets.ts).
import type { EvmTx, Ports } from '@payeeonly/session';
import type { SimulationControl } from '@payeeonly/session/sim';

export type Question =
  | { ask: 'connect' }
  | { ask: 'pay'; to: string; amount: string }
  | { ask: 'settle'; tx: EvmTx };

export interface Desk {
  /** What a wallet is being asked now. Null: nothing. The same object until it is answered. */
  question(): Question | null;
  subscribe(listener: () => void): () => void;
  answer(approved: boolean): void;
}

export function deskFor({ ports, control }: { ports: Ports; control: SimulationControl }): { ports: Ports; desk: Desk } {
  let open: { question: Question; answer: (approved: boolean) => void } | null = null;
  const listeners = new Set<() => void>();
  const change = (next: typeof open): void => {
    open = next;
    for (const l of listeners) l();
  };
  /** A newer question ends an open one as declined, as in Noir Wallet 2.3.0. */
  const ask = (question: Question): Promise<boolean> =>
    new Promise((resolve) => {
      open?.answer(false);
      change({ question, answer: (approved) => (change(null), resolve(approved)) });
    });
  /** Lets the wallet behind answer. Declined: it is told to decline for as long as it takes to say so. */
  async function pass<T>(question: Question, declined: 'wallet-connect-declined' | 'wallet-declined' | 'evm-declined', go: () => Promise<T>): Promise<T> {
    if (await ask(question)) return go();
    const before = control.faults().includes(declined);
    control.set(declined);
    try {
      return await go();
    } finally {
      if (!before) control.clear(declined);
    }
  }
  const { wallet, evm } = ports;
  return {
    ports: {
      ...ports,
      wallet: {
        ...wallet,
        connect: () => pass({ ask: 'connect' }, 'wallet-connect-declined', () => wallet.connect()),
        send: (a) => pass({ ask: 'pay', to: a.to, amount: a.amount }, 'wallet-declined', () => wallet.send(a)),
      },
      evm: {
        ...evm,
        send(a) {
          // The question lies on the desk now: for the page the wallet has it.
          a.asked();
          return pass({ ask: 'settle', tx: a.tx }, 'evm-declined', () => evm.send({ ...a, asked: () => {} }));
        },
      },
    },
    desk: {
      question: () => open?.question ?? null,
      subscribe(listener) {
        listeners.add(listener);
        return () => void listeners.delete(listener);
      },
      answer: (approved) => open?.answer(approved),
    },
  };
}
