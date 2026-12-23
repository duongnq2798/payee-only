// The payer's session (docs/SESSION.md section 5): one request, from the link to its receipt. This file starts, stops
// and connects the parts; prepare.ts holds what comes before the press, press.ts the press, follow.ts what comes after.
import { TERMS_VERSION, keyPrefix, type Deployment } from '../config.js';
import { isSimulatedRequest, readPayLink } from '../links.js';
import { createLive } from '../live.js';
import type { Ports, Stop } from '../ports.js';
import { requestTime } from '../rules.js';
import { note } from '../texts.js';
import type { PaySession, PaySnapshot, RequestFacts } from '../types.js';
import { blockersOf } from './blockers.js';
import { sameRun, type PayContext } from './context.js';
import { createFollow } from './follow.js';
import { createPrepare, noRefund } from './prepare.js';
import { createPress } from './press.js';
import { recordBox, recordKey } from './record.js';

/** The clock is looked at this often, for everything that passes with time. */
const LOOK_MS = 1000;

export function createPaySession(a: { link: string; deployment: Deployment; ports: Ports }): PaySession {
  const { ports, deployment } = a;
  const link = readPayLink(a.link, deployment, ports.page.origin);
  // T5: a request out of a demonstration is not paid with real money.
  const refused = link.at === 'ok' && !ports.simulated && isSimulatedRequest(link.terms.reference);
  const live = createLive<PaySnapshot>(
    {
      simulated: ports.simulated,
      link,
      chain: refused ? { at: 'blocked', why: note('SIMULATED_REQUEST'), invoice: null } : { at: 'checking' },
      time: link.at === 'ok' ? { expiresAt: Number(link.terms.expiry) * 1000, state: requestTime(link.terms.expiry, ports.clock.now()) } : null,
      terms: { version: TERMS_VERSION, accepted: false },
      route: { state: 'asking', estimate: null },
      wallet: { at: 'looking' },
      refund: noRefund(null),
      quote: { at: 'none' },
      pay: { at: 'idle', notice: null },
      earlier: null,
      walletBusy: false,
      blockers: [],
      storage: null,
    },
    (s) => ({ blockers: blockersOf(s) }),
  );
  const shared = { getSnapshot: live.get, subscribe: live.subscribe };
  return link.at === 'ok' && !refused ? { ...shared, ...sessionOf(link, deployment, ports, live) } : { ...shared, ...noSession };
}

/** A link or a request that is refused: nothing is read, nothing is asked, no action does anything. */
const noSession: Omit<PaySession, 'getSnapshot' | 'subscribe'> = {
  start() {},
  stop() {},
  retry() {},
  acceptTerms() {},
  connect: async () => {},
  useRefundAddress() {},
  acceptHistory() {},
  refreshQuote: async () => {},
  pay: async () => {},
  useTxid: async () => note('TXID_NOT_NOW'),
  giveUp: async () => note('GIVE_UP_NOT_NOW'),
  checkNow: async () => {},
  forget: async () => false,
};

function sessionOf(facts: RequestFacts, deployment: Deployment, ports: Ports, live: PayContext['live']): typeof noSession {
  const key = recordKey(ports.simulated, facts.invoiceId);
  const c: PayContext = {
    ports,
    deployment,
    facts,
    live,
    box: recordBox({ store: ports.store, key, facts, deployment, origin: ports.page.origin }),
    fresh: { v: 1, payLink: facts.payLink, factory: deployment.factory, attempts: [], final: null },
    lock: key,
    started: false,
    run: 0,
    pressing: false,
    walletAsked: null,
    recordShown: false,
    lateIds: 0,
    holdsLock: false,
    real: null,
    used: new Set(),
    lastAct: ports.clock.now(),
  };
  const prepare = createPrepare(c);
  const follow = createFollow(c, prepare);
  const pay = createPress(c, prepare, follow);

  let stops: Stop[] = [];
  let cancelLook: Stop = () => {};
  const look = (): void => {
    cancelLook = ports.clock.after(LOOK_MS, look);
    prepare.look();
    follow.look();
  };
  /** The wallet is asked only once it is known whether this request needs it (M12). */
  const readAll = (): void => {
    const here = sameRun(c);
    prepare.readAll();
    void follow.sync().then(() => {
      // Stopped meanwhile: the record was not looked at in the run that goes on now.
      if (!here()) return;
      c.recordShown = true;
      prepare.walletChanged();
    });
  };

  return {
    start() {
      if (c.started) return;
      c.started = true;
      c.run++;
      c.lastAct = ports.clock.now();
      prepare.resume();
      stops = [
        ports.store.onChange((changed) => {
          if (changed === null || changed === `${keyPrefix(ports.simulated)}terms`) prepare.readTerms();
          if (changed === null || changed === key) void follow.sync();
        }),
        ports.wallet.onChange(prepare.walletChanged),
        ports.page.onVisible(prepare.pageVisible),
      ];
      prepare.readTerms();
      readAll();
      look();
    },
    stop() {
      if (!c.started) return;
      c.started = false;
      c.recordShown = false;
      c.run++;
      cancelLook();
      follow.stop();
      for (const s of stops) s();
      stops = [];
    },
    retry() {
      if (!c.started || c.pressing) return;
      c.lastAct = ports.clock.now();
      live.set({ storage: null });
      readAll();
    },
    acceptTerms: prepare.acceptTerms,
    connect: prepare.connect,
    useRefundAddress: prepare.useRefundAddress,
    acceptHistory: prepare.acceptHistory,
    refreshQuote: prepare.refreshQuote,
    pay,
    useTxid: follow.useTxid,
    giveUp: follow.giveUp,
    checkNow: follow.checkNow,
    forget: follow.forget,
  };
}
