// What the stage is shown and tested with: snapshots that it made itself over a simulated world in memory. For /_states, the
// drive and the tests; no page loads this file.
import { createPaySession, createSettleSession, type PaySnapshot, type RequestFacts } from '@payeeonly/session';
import { makeRequest } from '../example/example.ts';
import { makeReceipt } from '../example/list.ts';
import type { SimulatedWorld } from '../ground/simulated.ts';
import type { PageName } from '../pages.ts';
import { stagedWorld } from '../shared/stages.ts';
import type { Question } from './desk.ts';
import { stageFor, type StageSnapshot } from './stage.ts';
import type { TroubleId } from './troubles.ts';

/** A page of the simulation without a browser. `went`: where it was sent to. Its time runs twenty times as fast as on a page. */
export function staged(page: PageName, at: SimulatedWorld = stagedWorld(), hash = '') {
  const went: string[] = [];
  const { world, stage } = stageFor(at, page, {
    site: 'localhost:5175',
    hash: () => hash,
    onHash: () => () => {},
    open: (to) => void went.push(to),
    go: (to) => void went.push(to),
    reload: () => void went.push('reload'),
    after(ms, fn) {
      const timer = setTimeout(fn, Math.min(ms, 40));
      return () => clearTimeout(timer);
    },
    fresh: () => at,
    every: 10,
  });
  return { at, world, stage, went, now: stage.getSnapshot };
}

export async function until(is: () => boolean): Promise<void> {
  for (let i = 0; i < 600 && !is(); i++) await new Promise((done) => setTimeout(done, 5));
  if (!is()) throw new Error('the stage was not reached');
}

/** A payer on /demo/pay before the wallet was connected, with these switches on. */
export async function payer(at: SimulatedWorld, troubles: readonly TroubleId[] = []) {
  const facts: RequestFacts = await makeRequest(at);
  const s = staged('demo/pay', at, new URL(facts.payLink).hash);
  for (const id of troubles) s.stage.trouble(id, true);
  const session = createPaySession({ link: facts.payLink, deployment: at.deployment, ports: s.world.ports });
  session.start();
  session.acceptTerms(true);
  const pays = (): PaySnapshot => session.getSnapshot();
  const asks = (ask: Question['ask']): Promise<void> => until(() => s.now().question?.ask === ask);
  return {
    ...s,
    facts,
    session,
    pays,
    asks,
    async connect() {
      await until(() => pays().wallet.at === 'found');
      void session.connect();
      await asks('connect');
      s.stage.desk.answer(true);
      await until(() => pays().blockers.length === 0);
    },
    async press() {
      await until(() => pays().blockers.length === 0);
      void session.pay();
      await asks('pay');
    },
    end() {
      s.stage.stop();
      session.stop();
    },
  };
}

type Name = 'open' | 'connect' | 'asked' | 'declining' | 'running' | 'stopped' | 'arrived' | 'lost' | 'unmined' | 'switched';

/** The payer's page from the open request on. Each snapshot is the first of its kind. */
export async function payments(): Promise<Record<Name, StageSnapshot>> {
  const seen = {} as Record<Name, StageSnapshot>;
  const p = await payer(stagedWorld());
  await until(() => p.pays().wallet.at === 'found');
  seen.open = p.now();
  void p.session.connect();
  await p.asks('connect');
  seen.connect = p.now();
  p.stage.desk.answer(true);
  await p.press();
  seen.asked = p.now();
  p.stage.desk.answer(true);
  await until(() => p.now().time === 'running');
  seen.running = p.now();
  p.stage.holdTime(true);
  await until(() => p.now().time === 'stopped');
  seen.stopped = p.now();
  for (const id of ['bridge', 'source'] as const) p.stage.trouble(id, true);
  p.stage.holdTime(false);
  await until(() => p.now().time === 'running');
  seen.switched = p.now();
  p.end();

  const good = await payer(stagedWorld());
  await good.connect();
  await good.press();
  good.stage.desk.answer(true);
  await until(() => good.now().ended);
  seen.arrived = good.now();
  good.end();

  for (const [trouble, name] of [['declines', 'declining'], ['lost', 'lost'], ['unmined', 'unmined']] as const) {
    const q = await payer(stagedWorld(), [trouble]);
    await q.connect();
    await q.press();
    if (name === 'declining') seen[name] = q.now();
    else {
      q.stage.desk.answer(true);
      await until(() => q.now().wait !== null);
      seen[name] = q.now();
    }
    q.end();
  }
  return seen;
}

/** The pages on which nothing has been made yet, and the wallet for BNB Chain. */
export async function others(): Promise<Record<'new' | 'requests' | 'r' | 'settle', StageSnapshot>> {
  const first = (page: PageName): StageSnapshot => {
    const { stage, now } = staged(page);
    stage.stop();
    return now();
  };
  const at = stagedWorld();
  await makeReceipt(at);
  const facts = await makeRequest(at);
  at.control.transfer(facts.invoiceAddress, facts.terms.amount);
  const s = staged('demo/requests', at);
  const session = createSettleSession({ deployment: at.deployment, ports: s.world.ports });
  session.start();
  void session.settle([facts]);
  await until(() => s.now().question?.ask === 'settle');
  const settle = s.now();
  session.stop();
  s.stage.stop();
  return { new: first('demo/new'), requests: first('demo/requests'), r: first('demo/r'), settle };
}
