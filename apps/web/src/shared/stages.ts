// What the shared parts are shown and tested with: snapshots that the sessions made themselves over a simulated world in
// memory. For /_states, the drive and the tests; no page loads this file.
import {
  createBook, createPaySession, createReceiptSession, createSettleSession,
  type BookSnapshot, type Draft, type PaySnapshot, type Ports, type ReceiptSnapshot, type RequestFacts, type SettleSnapshot,
} from '@payeeonly/session';
import type { SimulatedFault } from '@payeeonly/session/sim';
import { makeRequest, settleRequests } from '../example/example.ts';
import { memoryStore, worldOver, type SimulatedWorld } from '../ground/simulated.ts';

const SECOND = 1000;
const MINUTE = 60 * SECOND;
/** Where every simulated world of this file begins, so that two pictures of one state are the same. */
export const START = Date.UTC(2027, 0, 3, 10, 30);

export function stagedWorld(startsAt = START): SimulatedWorld {
  const ahead = startsAt - Date.now();
  const clock = {
    now: () => Date.now() + ahead,
    after(ms: number, fn: () => void) {
      const timer = setTimeout(fn, ms);
      return () => clearTimeout(timer);
    },
  };
  return worldOver({ clock, store: memoryStore(), page: { visible: () => true, onVisible: () => () => {}, origin: 'http://localhost:5175/demo' } });
}

/** The simulated services answer within a few turns of the event loop. */
async function until(is: () => boolean): Promise<void> {
  for (let i = 0; i < 600 && !is(); i++) await new Promise((done) => setTimeout(done, 5));
  if (!is()) throw new Error('the stage was not reached');
}

export type Stage = Extract<PaySnapshot['pay'], { at: 'sent' }>['track']['stage'];
export interface Paid {
  at: SimulatedWorld;
  facts: RequestFacts;
  receiptLink: string;
  /** Before the press, and while the wallet has it. */
  ready: PaySnapshot;
  wallet: PaySnapshot;
  /** The first snapshot of each stage that the payment came through, in their order. */
  stages: Map<Stage, PaySnapshot>;
}

/** One payment from the open request to its end, looked at every ten seconds. */
export async function paid({ fault, settle = true, startsAt, draft }: { fault?: SimulatedFault; settle?: boolean; startsAt?: number; draft?: Partial<Draft> } = {}): Promise<Paid> {
  const at = stagedWorld(startsAt);
  const facts = await makeRequest(at, draft);
  if (fault) at.control.set(fault);
  const session = createPaySession({ link: facts.payLink, ...at });
  const now = session.getSnapshot;
  session.start();
  try {
    await until(() => now().wallet.at === 'found');
    session.acceptTerms(true);
    await session.connect();
    await until(() => now().blockers.length === 0);
    const ready = now();
    const stages: Paid['stages'] = new Map();
    let receiptLink = '';
    const look = (): void => {
      const s = now();
      if (s.pay.at !== 'sent') return;
      receiptLink = s.pay.receiptLink;
      if (!stages.has(s.pay.track.stage)) stages.set(s.pay.track.stage, s);
    };
    session.subscribe(look);
    at.control.holdWallet();
    void session.pay();
    await until(() => now().pay.at === 'wallet');
    const wallet = now();
    at.control.releaseWallet();
    await until(() => now().pay.at === 'sent');
    const last: Stage[] = ['delivered', 'refunded', 'failed', 'short'];
    for (let i = 0; i < 60 && !last.some((s) => stages.has(s)); i++) {
      at.control.advance(10 * SECOND);
      await session.checkNow();
    }
    if (settle && stages.has('delivered')) {
      at.control.advance(MINUTE);
      await settleRequests(at, [facts]);
      await session.checkNow();
    }
    return { at, facts, receiptLink, ready, wallet, stages };
  } finally {
    session.stop();
  }
}

/** The answer of the wallet got lost, and the route shows that something came. */
export async function unclear(): Promise<PaySnapshot> {
  const at = stagedWorld();
  const facts = await makeRequest(at);
  at.control.set('wallet-answer-lost');
  // A record that names the payment would end the doubt.
  at.control.set('status-bad-hashes');
  const session = createPaySession({ link: facts.payLink, ...at });
  const now = session.getSnapshot;
  session.start();
  try {
    await until(() => now().wallet.at === 'found');
    session.acceptTerms(true);
    await session.connect();
    await until(() => now().blockers.length === 0);
    await session.pay();
    at.control.advance(3 * MINUTE);
    await session.checkNow();
    await until(() => {
      const { pay } = now();
      return pay.at === 'unclear' && pay.seen.at === 'something';
    });
    return now();
  } finally {
    session.stop();
  }
}

/** Another browser opens a request that was paid from elsewhere. */
export async function paidElsewhere(settle: boolean): Promise<PaySnapshot> {
  const at = stagedWorld();
  const facts = await makeRequest(at);
  at.control.transfer(facts.invoiceAddress, facts.terms.amount);
  if (settle) await settleRequests(at, [facts]);
  const session = createPaySession({ link: facts.payLink, ...at });
  session.start();
  try {
    await until(() => session.getSnapshot().chain.at === 'blocked');
    return session.getSnapshot();
  } finally {
    session.stop();
  }
}

/** One check of a receipt: every snapshot on the way to its result, which is the last. */
export async function checked({ at, receiptLink }: Pick<Paid, 'at' | 'receiptLink'>, ports: Partial<Ports> = {}): Promise<ReceiptSnapshot[]> {
  const session = createReceiptSession({ link: receiptLink, deployment: at.deployment, ports: { ...at.ports, ...ports } });
  const seen = [session.getSnapshot()];
  session.subscribe(() => seen.push(session.getSnapshot()));
  session.start();
  try {
    await until(() => ['done', 'failed'].includes(session.getSnapshot().check.at) && session.getSnapshot().invoice !== null);
    return seen;
  } finally {
    session.stop();
  }
}

export interface Waiting {
  at: SimulatedWorld;
  /** The list of a payee: money waits for the first `waiting` of its requests. */
  list(): Promise<BookSnapshot['entries']>;
}
const DRAFTS: Array<Partial<Draft>> = [{}, { amount: '120.00', reference: 'Logo, second half' }, { amount: '9.90', reference: 'Hosting' }, { amount: '20.00', reference: 'Translation of one page' }];
export async function waiting(count: number, requests = 4): Promise<Waiting> {
  const at = stagedWorld();
  for (let i = 0; i < requests; i++) {
    const facts = await makeRequest(at, DRAFTS[i % DRAFTS.length]);
    if (i < count) at.control.transfer(facts.invoiceAddress, facts.terms.amount);
    at.control.advance(MINUTE);
  }
  return {
    at,
    async list() {
      const book = createBook(at);
      await book.refresh();
      return book.getSnapshot().entries;
    },
  };
}

/** One press of settle: the snapshot before it, and every one until it has ended. */
export async function settled(at: SimulatedWorld, requests: readonly RequestFacts[], ports: Partial<Ports> = {}): Promise<SettleSnapshot[]> {
  const session = createSettleSession({ deployment: at.deployment, ports: { ...at.ports, ...ports } });
  session.start();
  const seen = [session.getSnapshot()];
  session.subscribe(() => seen.push(session.getSnapshot()));
  await session.settle(requests);
  session.stop();
  return seen;
}

/** The simulation has one wallet for BNB Chain. This is the same one under two names. */
export const twoWallets = ({ evm }: Ports): Pick<Ports, 'evm'> => ({
  evm: { ...evm, list: () => evm.list().flatMap((w) => [w, { id: `second ${w.id}`, label: `Second ${w.label.toLowerCase().replace('evm', 'EVM')}` }]) },
});
