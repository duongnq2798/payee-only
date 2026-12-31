// What the payer's page is shown and tested with: snapshots that its session made itself over a simulated world in memory. For
// /_states, the drive and the tests; no page loads this file.
import { TEXTS, createPaySession, otherWay, type Draft, type Note, type PaySession, type PaySnapshot, type RequestFacts } from '@payeeonly/session';
import type { SimulatedFault } from '@payeeonly/session/sim';
import { makeRequest, settleRequests } from '../example/example.ts';
import type { SimulatedWorld } from '../ground/simulated.ts';
import { once } from '../shared/staged.tsx';
import { paid, stagedWorld, type Stage } from '../shared/stages.ts';

const MINUTE = 60_000;

interface Play {
  at: SimulatedWorld;
  facts: RequestFacts;
  session: PaySession;
  now: () => PaySnapshot;
  until: (is: (s: PaySnapshot) => boolean) => Promise<PaySnapshot>;
}
interface Scene {
  faults?: SimulatedFault[];
  draft?: Partial<Draft>;
  /** Another link than that of the request. */
  link?: (facts: RequestFacts) => string;
  /** Before the page is opened. */
  before?: (at: SimulatedWorld, facts: RequestFacts) => void | Promise<void>;
}

/** Opens the page on a request and plays until `play` has the snapshot it wants. */
const scene = (play: (p: Play) => Promise<PaySnapshot>, { faults = [], draft, link, before }: Scene = {}) => async (): Promise<PaySnapshot> => {
  const at = stagedWorld();
  const facts = await makeRequest(at, draft);
  for (const f of faults) at.control.set(f);
  await before?.(at, facts);
  const session = createPaySession({ link: link?.(facts) ?? facts.payLink, ...at });
  const now = session.getSnapshot;
  const until: Play['until'] = async (is) => {
    for (let i = 0; i < 600 && !is(now()); i++) await new Promise((done) => setTimeout(done, 5));
    if (!is(now())) throw new Error(`the stage was not reached: ${now().pay.at}, ${now().wallet.at}, ${now().blockers.map((b) => b.code).join(' ')}`);
    return now();
  };
  session.start();
  try {
    return await play({ at, facts, session, now, until });
  } finally {
    session.stop();
  }
};

const still = (s: PaySnapshot): boolean => s.chain.at !== 'checking' && s.wallet.at !== 'looking' && s.route.state !== 'asking';
const opened = (o?: Scene) => scene(({ until }) => until(still), o);

/** Connects the wallet and accepts the terms. */
async function answer({ session, until }: Play): Promise<PaySnapshot> {
  await until((s) => s.wallet.at === 'found');
  session.acceptTerms(true);
  await session.connect();
  return until((s) => s.quote.at !== 'none' && s.quote.at !== 'asking' && s.refund.history.at === 'known' && s.bridge.at !== 'none' && s.bridge.at !== 'asking');
}
const answered = (o?: Scene) => scene(answer, o);

/** Presses Pay and waits for what comes of it. */
const pressed = (is: (s: PaySnapshot) => boolean, during: SimulatedFault[] = [], o?: Scene) =>
  scene(async (p) => {
    await answer(p);
    for (const f of during) p.at.control.set(f);
    void p.session.pay();
    return p.until(is);
  }, o);

/** The ZEC of the wallet is transparent: so its address has a history, whatever an index says, and the payer accepts that first. */
async function unshielded(p: Play): Promise<PaySnapshot> {
  await answer(p);
  p.session.acceptHistory(true);
  return p.until((s) => s.wallet.at === 'connected' && s.wallet.enough === 'after-shielding' && s.blockers.length === 0);
}
/** The payer asks the wallet to shield. */
const shielding = (is: (s: PaySnapshot) => boolean, during: SimulatedFault[] = []) =>
  scene(
    async (p) => {
      await unshielded(p);
      for (const f of during) p.at.control.set(f);
      void p.session.shield();
      return p.until(is);
    },
    { faults: ['wallet-transparent-only'] },
  );

/** A payment that was settled, and what the wallet says to the question to sign its receipt. */
const signing = (is: (s: PaySnapshot) => boolean, during: SimulatedFault[] = []) => async (): Promise<PaySnapshot> => {
  const { at, facts } = await paid();
  for (const f of during) at.control.set(f);
  const session = createPaySession({ link: facts.payLink, ...at });
  session.start();
  try {
    const until = async (there: (s: PaySnapshot) => boolean): Promise<PaySnapshot> => {
      for (let i = 0; i < 600 && !there(session.getSnapshot()); i++) await new Promise((done) => setTimeout(done, 5));
      return session.getSnapshot();
    };
    await until((s) => s.proof.at === 'ready');
    void session.signReceipt('Order 4711');
    const s = await until(is);
    if (!is(s)) throw new Error(`the stage was not reached: ${s.proof.at}`);
    return s;
  } finally {
    session.stop();
  }
};

/** The wallet gave no usable answer, `minutes` ago. */
const doubt = (minutes: number, faults: SimulatedFault[], then?: (p: Play) => Promise<void>) =>
  scene(async (p) => {
    await answer(p);
    for (const f of faults) p.at.control.set(f);
    await p.session.pay();
    await p.until((s) => s.pay.at === 'unclear');
    p.at.control.advance(minutes * MINUTE);
    await p.session.checkNow();
    await then?.(p);
    return p.until((s) => s.pay.at === 'unclear' && s.pay.seen.at !== 'asking');
  });

async function giveUp({ session, until }: Play): Promise<PaySnapshot> {
  await until((s) => s.pay.at === 'unclear' && s.pay.seen.at === 'nothing-yet');
  const refused = await session.giveUp({ walletSynced: true, noActivity: true, balanceUnchanged: true, declinedMyself: true });
  if (refused) throw new Error(refused.text);
  return until((s) => s.pay.at === 'idle' && s.blockers.length === 0);
}

const givenUp = scene(async (p) => {
  await answer(p);
  p.at.control.set('wallet-error');
  await p.session.pay();
  return giveUp(p);
});

/** The first payment went out although it was given up. The payer finds its id while the second one is open. */
const twice = scene(async (p) => {
  await answer(p);
  p.at.control.set('wallet-no-txid');
  await p.session.pay();
  const { pay } = p.now();
  if (pay.at !== 'unclear') throw new Error('the first payment is not open');
  await giveUp(p);
  p.at.control.clear();
  p.at.control.set('wallet-error');
  await p.session.pay();
  await p.until((s) => s.pay.at === 'unclear');
  p.at.control.advance(2 * MINUTE);
  const { swapDetails } = await p.at.ports.route.status(pay.depositAddress);
  const [first] = swapDetails.originChainTxHashes as Array<{ hash: string }>;
  await p.session.useTxid(first?.hash ?? '');
  return p.until((s) => s.earlier !== null);
});

// ---- From another wallet ----

/** The payer opens the part about it, and `then` goes on from there. */
const other = (then?: (p: Play) => Promise<void>, o?: Scene) =>
  scene(async (p) => {
    await p.until(still);
    p.session.openOther();
    await then?.(p);
    return p.now();
  }, o);
/** Says it, and `then` is what comes after. */
const said = (then?: (p: Play) => Promise<void>, o?: Scene) =>
  other(async (p) => {
    await p.session.saidOther();
    await then?.(p);
  }, o);
/** The time of the request runs down to `minutes` before its expiry. The browser remembers what was said. */
const leaves = (minutes: number) => async ({ at, facts, until }: Play): Promise<void> => {
  at.control.advance(Number(facts.terms.expiry) * 1000 - at.ports.clock.now() - minutes * MINUTE);
  await until((s) => s.time?.state === (minutes > 0 ? 'short' : 'passed'));
};
/** The looks at BNB Chain have come to their end. */
const limit = (make: () => Promise<PaySnapshot>) =>
  changed(make, ({ other: o }) => (o.at === 'closed' ? {} : { other: { ...o, watching: false, reading: { code: 'OTHER_LIMIT', text: TEXTS.OTHER_LIMIT(false) } } }));
/** `usdt`: how much of it the other wallet sends. */
const arrives = (usdt?: bigint, settle = false) => async ({ at, facts, session, until }: Play): Promise<void> => {
  if (!(await at.control.payElsewhere(usdt === undefined ? {} : { usdt }))) throw new Error('the other wallet did not send');
  at.control.advance(20 * MINUTE);
  await session.watchOther();
  if (settle) {
    await settleRequests(at, [facts]);
    at.control.advance(MINUTE);
    await session.watchOther();
  }
  await until((s) => s.chain.at === (usdt !== undefined && usdt < facts.terms.amount ? 'ok' : 'blocked'));
};
/** This browser stores nothing more. */
const full = (at: SimulatedWorld): void => void Object.assign(at.ports.store, { set() { throw new Error('full'); } });

/** One payment for all of its stages. */
const payment = once(() => paid());
const ended = { refunded: once(() => paid({ fault: 'route-refund' })), failed: once(() => paid({ fault: 'route-failure' })), short: once(() => paid({ fault: 'route-short' })) };
const stage = (of: () => ReturnType<typeof paid>, which: Stage) => async (): Promise<PaySnapshot> => {
  const s = (await of()).stages.get(which);
  if (!s) throw new Error(`the payment did not come through ${which}`);
  return s;
};

// ---- Changed in the one point that the name says ----

const note = <C extends 'STORAGE_OFF' | 'STORAGE_UNREADABLE' | 'STORAGE_COPY' | 'SIMULATED_REQUEST' | 'TXID_EARLIER' | 'GIVE_UP_ROUTE_UNREAD' | 'TRACK_LIMIT' | 'WALLET_BUSY' | 'PAYEE_FLAGGED'>(code: C): Note => ({ code, text: TEXTS[code]() });
const changed = (make: () => Promise<PaySnapshot>, change: (s: PaySnapshot) => Partial<PaySnapshot>) => async (): Promise<PaySnapshot> => {
  const s = await make();
  return { ...s, ...change(s) };
};
/** With a note of the session about the amounts. */
const noted = (make: () => Promise<PaySnapshot>, of: Note) => changed(make, (s) => track(s, { notes: [of] }));
const track = (s: PaySnapshot, x: Partial<Extract<PaySnapshot['pay'], { at: 'sent' }>['track']>): Partial<PaySnapshot> => (s.pay.at === 'sent' ? { pay: { ...s.pay, track: { ...s.pay.track, ...x } } } : {});
/** As a page over the real services has it: with links to the explorers, and without the mark of the simulation. */
export const real = (make: () => Promise<PaySnapshot>) =>
  changed(make, ({ link }) => ({ simulated: false, link: link.at === 'ok' ? { ...link, terms: { ...link.terms, reference: link.terms.reference.replace('[simulation] ', '') } } : link }));

const ready = answered();
const found = opened();
const earlier = once(twice);

export { note };
export const SCENES = {
  'link-refused': scene(async ({ now }) => now(), { link: () => '#v1.not-a-request' }),
  'simulated-request': changed(real(found), () => ({ chain: { at: 'blocked', why: note('SIMULATED_REQUEST'), invoice: null } })),
  checking: scene(async ({ now }) => now()),
  unread: opened({ faults: ['chain-unreadable'] }),
  'no-factory': real(opened({ faults: ['no-factory'] })),
  flagged: opened({ faults: ['payee-flagged'] }),
  'paid-waits': opened({ before: (at, f) => at.control.transfer(f.invoiceAddress, f.terms.amount) }),
  'paid-settled': opened({
    before: async (at, f) => {
      at.control.transfer(f.invoiceAddress, f.terms.amount);
      await settleRequests(at, [f]);
    },
  }),
  part: opened({ before: (at, f) => at.control.transfer(f.invoiceAddress, 12n * 10n ** 18n) }),
  short: opened({ before: (at, f) => at.control.advance(Number(f.terms.expiry) * 1000 - at.ports.clock.now() - 20 * MINUTE) }),
  'part-real': real(opened({ faults: ['wallet-absent'], before: (at, f) => at.control.transfer(f.invoiceAddress, 12n * 10n ** 18n) })),
  expired: opened({ before: (at, f) => at.control.advance(Number(f.terms.expiry) * 1000 - at.ports.clock.now() + 20 * MINUTE) }),
  looking: changed(found, () => ({ wallet: { at: 'looking' } })),
  absent: real(opened({ faults: ['wallet-absent'] })),
  'absent-silent': real(opened({ faults: ['wallet-absent', 'route-unreachable'] })),
  'absent-no-pair': real(opened({ faults: ['wallet-absent', 'route-pair-missing'] })),
  found,
  'connect-declined': scene(
    async ({ session, until }) => {
      await until((s) => s.wallet.at === 'found');
      await session.connect();
      return until((s) => s.wallet.at === 'found' && s.wallet.notice !== null);
    },
    { faults: ['wallet-connect-declined'] },
  ),
  connecting: scene(async ({ at, session, until }) => {
    await until((s) => still(s));
    at.control.holdWallet();
    void session.connect();
    return until((s) => s.wallet.at === 'connecting');
  }),
  'wrong-network': scene(
    async ({ session, until }) => {
      await until(still);
      await session.connect();
      return until((s) => s.wallet.at === 'wrong-network');
    },
    { faults: ['wallet-wrong-network'] },
  ),
  connected: scene(async ({ session, until }) => {
    await until((s) => s.wallet.at === 'found');
    await session.connect();
    return until((s) => s.wallet.at === 'connected');
  }),
  'quote-asking': changed(ready, (s) => ({ quote: { at: 'asking', previousZec: null }, refund: { ...s.refund, history: { at: 'asking' } }, blockers: [{ code: 'HISTORY_ASKING', text: TEXTS.HISTORY_ASKING() }] })),
  ready,
  'ready-eight-digits': answered({ draft: { amount: '3.460209' } }),
  'ready-real': real(ready),
  'history-found': answered({ faults: ['history-found'] }),
  'history-unreadable': answered({ faults: ['history-unreadable'] }),
  'refund-not-own': scene(async (p) => {
    const { refund } = await answer(p);
    p.at.control.switchAccount();
    await p.until((s) => s.refund.address !== refund.address);
    p.session.useRefundAddress(refund.address, false);
    return p.until((x) => x.blockers[0]?.code === 'REFUND_OWN');
  }),
  'refund-problem': scene(async (p) => {
    await answer(p);
    p.session.useRefundAddress('t1notanaddress', false);
    return p.until((x) => x.refund.problem !== null);
  }),
  'not-enough': changed(ready, (s) => (s.wallet.at === 'connected' ? { wallet: { ...s.wallet, enough: 'no' } } : {})),
  'not-shielded': scene(unshielded, { faults: ['wallet-transparent-only'] }),
  'shield-asked': shielding((s) => s.shield.at === 'wallet', ['wallet-no-answer']),
  'shield-declined': shielding((s) => s.shield.at === 'idle' && s.shield.notice !== null, ['wallet-declined']),
  shielding: shielding((s) => s.shield.at === 'moving'),
  'clock-off': answered({ before: (at) => at.control.setClockSkew(20 * MINUTE) }),
  'too-small': answered({ before: (at) => at.control.setSmallestAmount(60n * 10n ** 18n) }),
  paused: answered({ faults: ['route-paused'] }),
  'route-unreachable': answered({ faults: ['route-unreachable'] }),
  'quote-unsigned': answered({ before: (at) => void Object.assign(at.ports, { quoteSignature: async () => 'invalid' }) }),
  'bridge-still': answered({ faults: ['bridge-still'] }),
  'bridge-unread': answered({ faults: ['bridge-unreadable'] }),
  'own-window': answered({ faults: ['wallet-own-window-only'] }),
  declined: pressed((s) => s.pay.at === 'idle' && s.pay.notice !== null && s.blockers.length === 0, ['wallet-declined']),
  signature: pressed((s) => s.pay.at === 'idle' && s.pay.notice?.code === 'QUOTE_SIGNATURE', ['quote-swapped']),
  'signature-old-browser': answered({ before: (at) => void Object.assign(at.ports, { quoteSignature: async () => 'unsupported' }) }),
  preparing: scene(async (p) => {
    await answer(p);
    const seen: PaySnapshot[] = [];
    p.session.subscribe(() => seen.push(p.now()));
    p.at.control.holdWallet();
    void p.session.pay();
    await p.until((s) => s.pay.at === 'wallet');
    const s = seen.find((x) => x.pay.at === 'preparing' && x.pay.doing === 'maximum');
    if (!s) throw new Error('nothing was prepared');
    return s;
  }),
  'ask-price': scene(async (p) => {
    await answer(p);
    p.at.control.movePrice(4);
    await p.session.pay();
    return p.until((s) => s.pay.at === 'ask-price');
  }),
  'ask-market': pressed((s) => s.pay.at === 'ask-price', ['market-apart']),
  'ask-price-still': scene(
    async (p) => {
      await answer(p);
      p.session.acceptStill(true);
      await p.until((s) => s.blockers.length === 0);
      p.at.control.movePrice(4);
      await p.session.pay();
      return p.until((s) => s.pay.at === 'ask-price');
    },
    { faults: ['bridge-still'] },
  ),
  'ask-maximum': pressed((s) => s.pay.at === 'ask-maximum', ['maximum-unreadable']),
  'other-tab': scene(async (p) => {
    await answer(p);
    p.at.control.holdWallet();
    const other = createPaySession({ link: p.facts.payLink, ...p.at });
    void p.session.pay();
    await p.until((s) => s.pay.at === 'wallet');
    other.start();
    try {
      for (let i = 0; i < 400 && other.getSnapshot().pay.at !== 'other-tab'; i++) await new Promise((done) => setTimeout(done, 5));
      return other.getSnapshot();
    } finally {
      other.stop();
    }
  }),
  wallet: pressed((s) => s.pay.at === 'wallet', ['wallet-no-answer']),
  'wallet-own-window': pressed((s) => s.pay.at === 'wallet', ['wallet-no-answer'], { faults: ['wallet-own-window-only'] }),
  'wallet-overdue': scene(async (p) => {
    await answer(p);
    p.at.control.holdWallet();
    void p.session.pay();
    await p.until((s) => s.pay.at === 'wallet');
    p.at.control.advance(3 * MINUTE);
    return p.until((s) => s.pay.at === 'wallet' && s.pay.overdue);
  }),
  unclear: doubt(1, ['wallet-not-synced']),
  'unclear-seen': doubt(3, ['wallet-answer-lost', 'status-bad-hashes']),
  'unclear-unread': doubt(3, ['wallet-answer-lost', 'status-unreadable', 'zcash-down', 'bridge-unreadable']),
  'unclear-over': doubt(100, ['wallet-error']),
  'unclear-expired': scene(async (p) => {
    await answer(p);
    p.at.control.set('wallet-expires');
    await p.session.pay();
    for (let i = 0; i < 30 && p.now().pay.at !== 'unclear'; i++) {
      p.at.control.advance(5 * MINUTE);
      await p.session.checkNow();
    }
    return p.until((s) => s.pay.at === 'unclear' && s.pay.seen.at !== 'asking');
  }),
  'given-up': givenUp,
  sent: stage(payment, 'sent'),
  seen: stage(payment, 'seen'),
  converting: stage(payment, 'converting'),
  'converting-real': real(stage(payment, 'converting')),
  'converting-troubled': changed(stage(payment, 'converting'), (s) => track(s, { error: 'no answer', otherDeposits: 1 })),
  stopped: changed(stage(payment, 'converting'), (s) => track(s, { polling: false, stopped: note('TRACK_LIMIT') })),
  'storage-copy': changed(stage(payment, 'seen'), () => ({ storage: note('STORAGE_COPY') })),
  delivered: stage(payment, 'delivered'),
  settled: stage(payment, 'settled'),
  'sent-less': noted(stage(payment, 'seen'), { code: 'PAID_LESS', text: TEXTS.PAID_LESS('0.0650 ZEC', '0.0692 ZEC') }),
  'arrived-more': noted(stage(payment, 'delivered'), { code: 'PAID_MORE', text: TEXTS.PAID_MORE('60.50 USDT', '48.50 USDT', false) }),
  'settled-more': noted(
    changed(stage(payment, 'settled'), (s) => (s.pay.at === 'sent' && s.pay.track.invoice ? track(s, { invoice: { ...s.pay.track.invoice, totalPaid: 60_500_000_000_000_000_000n } }) : {})),
    { code: 'PAID_MORE', text: TEXTS.PAID_MORE('60.50 USDT', '48.50 USDT', true) },
  ),
  'sign-asked': signing((s) => s.proof.at === 'wallet' && s.walletBusy, ['wallet-no-answer']),
  'sign-other-account': signing((s) => s.proof.at === 'ready' && s.proof.notice !== null, ['wallet-other-account']),
  signed: signing((s) => s.proof.at === 'signed'),
  refunded: stage(ended.refunded, 'refunded'),
  failed: stage(ended.failed, 'failed'),
  'too-little': stage(ended.short, 'short'),
  'storage-off': changed(found, () => ({ storage: note('STORAGE_OFF') })),
  'storage-unreadable': changed(found, () => ({ storage: note('STORAGE_UNREADABLE') })),
  'wallet-busy': changed(ready, () => ({ walletBusy: true, blockers: [note('WALLET_BUSY')] })),
  earlier,
  'other-open': other(),
  'other-open-real': real(other()),
  'other-open-late': real(other(async ({ at, facts, session, until }) => {
    at.control.advance(Number(facts.terms.expiry) * 1000 - at.ports.clock.now() - 20 * MINUTE);
    session.retry();
    await until((s) => s.chain.at === 'ok' && !otherWay(s).possible);
  })),
  'other-open-limit': real(limit(other())),
  'other-open-unread': real(other(async ({ at, session, until }) => {
    at.control.set('chain-unreadable');
    session.retry();
    await until((s) => s.chain.at === 'unread' && s.other.at === 'open' && s.other.reading !== null);
  })),
  // What was shown once is asked about, whether the page is loaded anew or the payer goes back after a copy.
  'other-asks': other(async ({ session }) => session.closeOther(true)),
  'other-asks-real': real(other(async ({ session }) => session.closeOther(true))),
  'other-asks-late': real(other(async (p) => {
    p.session.closeOther(true);
    await leaves(-20)(p);
  })),
  'other-unsaved-limit': real(limit(other(async ({ at, session }) => {
    full(at);
    await session.saidOther();
  }))),
  'other-unsaved': real(other(async ({ at, session }) => {
    full(at);
    await session.saidOther();
  })),
  'other-said': said(),
  'other-unread': said(async ({ at, session }) => {
    at.control.set('chain-unreadable');
    await session.watchOther();
  }),
  'other-limit': limit(said()),
  'other-said-short': said(leaves(20)),
  'other-said-late': said(leaves(-20)),
  'other-unreadable': said(async ({ at, facts, session, until }) => {
    const { store } = at.ports;
    const key = store.keys().find((k) => k.endsWith(`other.${facts.invoiceId}`)) ?? '';
    session.stop();
    store.set(key, 'half of it');
    session.start();
    await until((s) => s.other.at === 'said' && s.other.since === null);
  }),
  'other-flagged': said(async ({ at, session, until }) => {
    at.control.set('payee-flagged');
    session.retry();
    await until((s) => s.chain.at === 'blocked');
  }),
  'other-not-taken-back': said(async ({ at, session }) => {
    at.control.set('chain-unreadable');
    await session.takeBackOther();
  }),
  'other-part': said(arrives(12n * 10n ** 18n)),
  'other-arrived': said(arrives()),
  'other-more': said(arrives(60n * 10n ** 18n)),
  'other-settled': said(arrives(undefined, true)),
  'earlier-refunded': async () => ({ ...(await stage(ended.refunded, 'refunded')()), earlier: (await earlier()).earlier }),
} satisfies Record<string, () => Promise<PaySnapshot>>;
