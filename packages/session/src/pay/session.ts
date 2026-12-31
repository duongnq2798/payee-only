// The payer's session (docs/SESSION.md section 5): one request, from the link to its receipt. This file starts, stops
// and connects the parts; prepare.ts holds what comes before the press, press.ts the press, follow.ts what comes after,
// bridge.ts the look at the bridge that all three need. shield.ts and proof.ts ask the wallet for something else than a payment,
// and other.ts is for a payment from a wallet that this page cannot reach.
import { TERMS_VERSION, keyPrefix, type Deployment } from '../config.js';
import { isSimulatedRequest, readPayLink } from '../links.js';
import { createLive } from '../live.js';
import type { PayPorts, Stop } from '../ports.js';
import { requestTime } from '../rules.js';
import { note } from '../texts.js';
import type { PaySession, PaySnapshot, RequestFacts } from '../types.js';
import { blockersOf } from './blockers.js';
import { bridgeOnScreen, createBridge, nothingKnown, type BridgeKnown } from './bridge.js';
import { sameRun, type PayContext } from './context.js';
import { createFollow } from './follow.js';
import { createOther, markBox } from './other.js';
import { createPrepare, noRefund } from './prepare.js';
import { createPress } from './press.js';
import { createProof, noProof, proofOnScreen, type ProofKnown } from './proof.js';
import { lateKey, recordBox, recordKey, type PayRecord } from './record.js';
import { createShield } from './shield.js';

/** The clock is looked at this often, for everything that passes with time. */
const LOOK_MS = 1000;

export function createPaySession(a: { link: string; deployment: Deployment; ports: PayPorts }): PaySession {
  const { ports, deployment } = a;
  const link = readPayLink(a.link, deployment, ports.page.origin);
  // T5: a request out of a demonstration is not paid with real money.
  const refused = link.at === 'ok' && !ports.simulated && isSimulatedRequest(link.terms.reference);
  const known = nothingKnown();
  const signed = noProof();
  const live = createLive<PaySnapshot>(
    {
      simulated: ports.simulated,
      link,
      chain: refused ? { at: 'blocked', why: note('SIMULATED_REQUEST'), invoice: null } : { at: 'checking' },
      time: link.at === 'ok' ? { expiresAt: Number(link.terms.expiry) * 1000, state: requestTime(link.terms.expiry, ports.clock.now()) } : null,
      terms: { version: TERMS_VERSION, accepted: false },
      route: { state: 'asking', estimate: null },
      wallet: { at: 'looking' },
      shield: { at: 'idle', notice: null },
      refund: noRefund(null),
      quote: { at: 'none' },
      bridge: { at: 'none' },
      pay: { at: 'idle', notice: null },
      other: { at: 'closed' },
      proof: { at: 'none' },
      earlier: null,
      walletBusy: false,
      ownWindowOnly: false,
      blockers: [],
      storage: null,
    },
    (s) => {
      const bridge = bridgeOnScreen(known, s.pay);
      return { bridge, proof: proofOnScreen(signed, s.pay), blockers: blockersOf({ ...s, bridge }) };
    },
  );
  const shared = { getSnapshot: live.get, subscribe: live.subscribe };
  return link.at === 'ok' && !refused ? { ...shared, ...sessionOf(link, deployment, ports, live, known, signed) } : { ...shared, ...noSession };
}

/** A link or a request that is refused: nothing is read, nothing is asked, no action does anything. */
const noSession: Omit<PaySession, 'getSnapshot' | 'subscribe'> = {
  start() {},
  stop() {},
  retry() {},
  acceptTerms() {},
  connect: async () => {},
  shield: async () => {},
  useRefundAddress() {},
  acceptHistory() {},
  acceptStill() {},
  refreshQuote: async () => {},
  pay: async () => {},
  openOther() {},
  closeOther() {},
  saidOther: async () => {},
  takeBackOther: async () => {},
  watchOther: async () => {},
  useTxid: async () => note('TXID_NOT_NOW'),
  giveUp: async () => note('GIVE_UP_NOT_NOW'),
  checkNow: async () => {},
  forget: async () => false,
  signReceipt: async () => {},
};

function sessionOf(facts: RequestFacts, deployment: Deployment, ports: PayPorts, live: PayContext['live'], known: BridgeKnown, signed: ProofKnown): typeof noSession {
  const key = recordKey(ports.simulated, facts.invoiceId);
  const late = lateKey(ports.simulated, facts.invoiceId);
  const fresh: PayRecord = { v: 1, payLink: facts.payLink, factory: deployment.factory, attempts: [], final: null };
  const c: PayContext = {
    ports,
    deployment,
    facts,
    live,
    box: recordBox({ store: ports.store, key, late, fresh, facts, deployment, origin: ports.page.origin }),
    mark: markBox(ports.store, ports.simulated, facts.invoiceId),
    fresh,
    lock: key,
    started: false,
    run: 0,
    pressing: false,
    walletAsked: null,
    walletWindow: false,
    recordShown: false,
    lateIds: 0,
    holdsLock: false,
    real: null,
    used: new Set(),
    lastAct: ports.clock.now(),
  };
  const bridge = createBridge(c, known);
  const prepare = createPrepare(c, bridge);
  const follow = createFollow(c, bridge, prepare);
  const other = createOther(c, prepare, follow);
  const pay = createPress(c, bridge, prepare, follow, other);
  const shield = createShield(c, prepare);
  const signReceipt = createProof(c, signed, prepare, follow.checkNow);

  let stops: Stop[] = [];
  let cancelLook: Stop = () => {};
  const look = (): void => {
    cancelLook = ports.clock.after(LOOK_MS, look);
    prepare.look();
    follow.look();
    other.look();
    shield.look();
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
      if (!ports.tabs.available) live.set({ storage: note('TABS_OFF') });
      stops = [
        ports.store.onChange((changed) => {
          if (changed === null || changed === `${keyPrefix(ports.simulated)}terms`) prepare.readTerms();
          if (changed === null || c.box.holds(changed)) void follow.sync();
          if (changed === null || c.mark.holds(changed)) other.sync(changed !== null);
        }),
        ports.wallet.onChange(prepare.walletChanged),
        ports.page.onVisible(() => {
          prepare.pageVisible();
          other.pageVisible();
          // A page that the browser had put to sleep heard of no change by another tab.
          void follow.sync();
        }),
      ];
      follow.anew();
      other.start();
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
      bridge.stop();
      for (const s of stops) s();
      stops = [];
    },
    retry() {
      if (!c.started || c.pressing) return;
      c.lastAct = ports.clock.now();
      live.set({ storage: ports.tabs.available ? null : note('TABS_OFF') });
      other.sync(false);
      readAll();
    },
    acceptTerms: prepare.acceptTerms,
    connect: prepare.connect,
    shield: shield.shield,
    useRefundAddress: prepare.useRefundAddress,
    acceptHistory: prepare.acceptHistory,
    acceptStill: bridge.accept,
    refreshQuote: prepare.refreshQuote,
    pay,
    openOther: other.open,
    closeOther: other.close,
    saidOther: other.said,
    takeBackOther: other.takeBack,
    watchOther: other.watch,
    useTxid: follow.useTxid,
    giveUp: follow.giveUp,
    checkNow: follow.checkNow,
    forget: follow.forget,
    signReceipt,
  };
}
