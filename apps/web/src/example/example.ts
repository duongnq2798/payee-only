// The example of the landing page and the examples of the simulation: made by the app itself, over simulated ports. No
// address, id or time below is written by hand, apart from what a payee would type.
import { createBook, createPaySession, createRequest, createSettleSession, type Draft, type RequestFacts } from '@payeeonly/session';
import type { SimulatedWorld } from '../ground/simulated.ts';

/** What the payee types in the example. The address belongs to nobody that we know: it is computed from a sentence. */
export const EXAMPLE = { payee: '0xb0Ea289C81Dd4037Fb63Fd89324d11491297829d', amount: '48.50', reference: 'Server rent, January' } as const;

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

/** Twelve o'clock UTC, `days` days from now, in seconds: a due time as a person would set it. */
const noonIn = (days: number, now: number): number => (Math.floor(now / DAY) + days) * (DAY / 1000) + 12 * 3600;

/** Creates a request in the simulated world, and puts it into the payee's list. */
export async function makeRequest(at: SimulatedWorld, draft: Partial<Draft> = {}): Promise<RequestFacts> {
  const book = createBook(at);
  const made = await createRequest({ ...EXAMPLE, expiry: noonIn(3, at.ports.clock.now()), ...draft }, { ...at, book });
  if (!('facts' in made)) throw new Error(`the example was refused: ${JSON.stringify(made)}`);
  return made.facts;
}

/** Waits until a session says what `done` looks for. The simulated services answer within a few turns of the event loop. */
async function until<S>(session: { getSnapshot(): S; subscribe(l: () => void): () => void }, done: (s: S) => boolean): Promise<S> {
  for (let i = 0; i < 400; i++) {
    const s = session.getSnapshot();
    if (done(s)) return s;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error('the example did not get on');
}

/** Pays a request in the simulated world and lets the time pass until the money is there. Returns the receipt link. */
export async function payRequest(at: SimulatedWorld, facts: RequestFacts, settle = true): Promise<string> {
  const session = createPaySession({ link: facts.payLink, deployment: at.deployment, ports: at.ports });
  session.start();
  try {
    await until(session, (s) => s.chain.at === 'ok' && s.wallet.at !== 'looking');
    session.acceptTerms(true);
    await session.connect();
    await until(session, (s) => s.blockers.length === 0);
    await session.pay();
    const { pay } = await until(session, (s) => s.pay.at === 'sent');
    if (pay.at !== 'sent') throw new Error('not sent');
    at.control.advance(9 * MINUTE);
    await session.checkNow();
    if (settle) await settleRequests(at, [facts]);
    return pay.receiptLink;
  } finally {
    session.stop();
  }
}

export async function settleRequests(at: SimulatedWorld, facts: readonly RequestFacts[]): Promise<void> {
  const session = createSettleSession(at);
  session.start();
  try {
    await session.settle(facts);
    await until(session, (s) => s.settle.at === 'done');
  } finally {
    session.stop();
  }
}
