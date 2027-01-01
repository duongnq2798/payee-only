// Every state of the receipt page, for /_states#receipt/<name>. The sessions made the snapshots, over the simulated world.
import { createPaySession, type Ports, type ReceiptSnapshot, type SettleSnapshot } from '@payeeonly/session';
import { RouteError, decodeProofLink, encodeProofLink } from '@zecpay/core';
import type { ReactNode } from 'react';
import { settleRequests } from '../example/example.ts';
import { zcashTx } from '../ground/links.ts';
import type { PageName } from '../pages.ts';
import type { Settling } from '../shared/index.ts';
import { once, staged, there, type State } from '../shared/staged.tsx';
import { checked, paid, settled, twoWallets, type Paid } from '../shared/stages.ts';
import type { BlockView } from './block.ts';
import { forge, tenTimes, untouched, type Forged, type Original, type Wanted } from './cheat.ts';
import { readPasted } from './pasted.ts';
import { ReceiptScreen, type ReceiptScreenProps } from './ReceiptScreen.tsx';
import { TryToCheat } from './TryToCheat.tsx';

const nothing = (): void => {};
const MINUTE = 60_000;

// ---- What the sessions make, once for all states that show it ----

export const originalOf = (s: ReceiptSnapshot): Original => {
  if (s.link.at !== 'ok') throw new Error('no receipt');
  return s.link;
};

const payment = once(() => paid());
const arrived = once(() => paid({ settle: false }));
/** The result as it stands while the page still looks again by itself. */
const looking = (seen: readonly ReceiptSnapshot[]): ReceiptSnapshot => there(seen.findLast((s) => s.nextCheckAt !== null));
/** The session was stopped after its result: nothing is looked for any more. */
const last = (seen: readonly ReceiptSnapshot[]): ReceiptSnapshot => there(seen.at(-1));

type Fault = Parameters<Paid['at']['control']['set']>[0];
/** In a world of its own: a fault holds for whoever asks the services of that world meanwhile. */
const during = async (fault: Fault): Promise<ReceiptSnapshot[]> => {
  const p = await paid();
  p.at.control.set(fault);
  return checked(p);
};
type Tx = NonNullable<Awaited<ReturnType<Ports['zcash'][number]['getTx']>>>;
/** The same sources with another answer: what the simulation itself has no switch for. */
const zcash = (p: Paid, change: (tx: Tx) => Partial<Tx>): Partial<Ports> => ({
  zcash: p.at.ports.zcash.map((z) => ({
    ...z,
    async getTx(id: string) {
      const tx = await z.getTx(id);
      return tx && { ...tx, ...change(tx) };
    },
  })),
});
const answering = (p: Paid, method: 'getBlock' | 'getTransactionReceipt', change: (answer: never) => object): Partial<Ports> => {
  const { bnb } = p.at.ports;
  const read = bnb[method] as (a: unknown) => Promise<never>;
  return { bnb: { ...bnb, [method]: async (a: unknown) => change(await read(a)) } as unknown as Ports['bnb'] };
};
/** The one simulated chain, as nodes of these operators. */
const nodes = (p: Paid, ...operators: string[]): NonNullable<Ports['bnbNodes']> => operators.map((operator) => ({ operator, read: p.at.ports.bnb }));
const DAYS = 4 * 24 * 3600;

/** The block of one of our real payments. */
const BLOCK = 3_715_748;

/** As a real page shows it: the names and links that the session gives when nothing calls itself simulated. `refundTo`: what the
 *  record names for refunds, when another wallet has chosen it. */
async function asReal(refundTo?: string): Promise<ReceiptSnapshot[]> {
  const p = await payment();
  const names = ['ZecBlock', 'Blockchair'];
  const getTx = (z: Ports['zcash'][number]) => async (id: string) => {
    const tx = await z.getTx(id);
    return tx && { ...tx, height: BLOCK, idCheckedFromBytes: true };
  };
  // A real check refuses the key of the simulated route, and a record without a signature it takes.
  const status = async (depositAddress: string) => {
    const record = await p.at.ports.route.status(depositAddress);
    const quoted = there(record.quoteResponse);
    const quoteRequest = { ...there(quoted.quoteRequest), ...(refundTo && { refundTo }) };
    return { ...record, quoteResponse: { ...quoted, quoteRequest, signature: undefined } };
  };
  const route = Object.assign(Object.create(p.at.ports.route) as Ports['route'], { status });
  return checked(p, { simulated: false, route, bnbNodes: nodes(p, 'bnbchain.org', 'publicnode.com'), zcash: p.at.ports.zcash.map((z, i) => ({ ...z, label: names[i] ?? z.name, url: zcashTx, getTx: getTx(z) })) });
}

/** Every receipt that a check can come to, by a short name. */
export const RECEIPTS = {
  paid: once(async () => checked(await payment())),
  oneSource: once(() => during('zcash-second-down')),
  noSource: once(() => during('zcash-down')),
  transparent: once(async () => checked(await payment(), zcash(await payment(), () => ({ transparentInputs: 2 })))),
  late: once(async () => {
    const p = await payment();
    return checked(p, { ...zcash(p, (tx) => ({ blockTime: (tx.blockTime ?? 0) + DAYS })), ...answering(p, 'getBlock', (b: { timestamp: bigint }) => ({ ...b, timestamp: b.timestamp + BigInt(DAYS) })) });
  }),
  part: once(async () => {
    const p = await paid({ settle: false });
    const data = `0x${(20n * 10n ** 18n).toString(16).padStart(64, '0')}`;
    return checked(p, answering(p, 'getTransactionReceipt', (r: { logs: object[] }) => ({ ...r, logs: r.logs.map((l) => ({ ...l, data })) })));
  }),
  overpaid: once(async () => {
    const p = await paid({ settle: false });
    p.at.control.transfer(p.facts.invoiceAddress, 10n * 10n ** 18n);
    p.at.control.advance(MINUTE);
    await settleRequests(p.at, [p.facts]);
    return checked(p);
  }),
  waits: once(async () => checked(await arrived())),
  /** The same payment, looked at four minutes before the USDT came. */
  inProgress: once(async () => {
    const p = await paid({ settle: false });
    p.at.control.advance(-4 * MINUTE);
    return checked(p);
  }),
  short: once(async () => checked(await paid({ fault: 'route-short' }))),
  refunded: once(async () => checked(await paid({ fault: 'route-refund' }))),
  routeFailed: once(async () => checked(await paid({ fault: 'route-failure' }))),
  noRecord: once(async () => {
    const p = await payment();
    const status = (): Promise<never> => Promise.reject(new RouteError('HTTP', 'no record of this deposit address', 404));
    return checked(p, { route: Object.assign(Object.create(p.at.ports.route) as Ports['route'], { status }) });
  }),
  routeDown: once(() => during('route-unreachable')),
  real: once(() => asReal()),
  /** Zodl and wallets like it take a fresh shielded address of their own. */
  elsewhere: once(() => asReal(`u1${'q8x5'.repeat(35)}`)),
  /** One operator of BNB Chain nodes answers, and there is no other. */
  oneNode: once(async () => {
    const p = await payment();
    return checked(p, { bnbNodes: nodes(p, 'node A') });
  }),
  /** Two operators name different blocks for the transfer. */
  nodesDiffer: once(async () => {
    const p = await payment();
    const [a, b] = nodes(p, 'node A', 'node B');
    const { bnb } = answering(p, 'getTransactionReceipt', (r: { logs: object[] }) => ({ ...r, logs: [] }));
    return checked(p, { bnbNodes: [there(a), { ...there(b), read: there(bnb) }] });
  }),
  /** The transfer is in a block that BNB Chain can still replace. */
  notFinal: once(async () => {
    const p = await payment();
    const { bnb } = answering(p, 'getBlock', (b: object) => b);
    const getBlock = async (a: { blockTag?: string }): Promise<unknown> => {
      const block = (await (p.at.ports.bnb.getBlock as (x: unknown) => Promise<{ number: bigint }>)(a)) as { number: bigint };
      return a.blockTag === 'finalized' ? { ...block, number: 1n } : block;
    };
    const read = { ...there(bnb), getBlock } as unknown as Ports['bnb'];
    return checked(p, { bnbNodes: ['node A', 'node B'].map((operator) => ({ operator, read })) });
  }),
} satisfies Record<string, () => Promise<ReceiptSnapshot[]>>;

/** The Zcash sources take their time: two of the four answers are there before theirs. */
const slowZcash = once(async () => {
  const p = await payment();
  const late = <T,>(answer: T): Promise<T> => new Promise((done) => setTimeout(() => done(answer), 200));
  return checked(p, { zcash: p.at.ports.zcash.map((z) => ({ ...z, getTx: async (id: string) => late(await z.getTx(id)) })) });
});

/** The same payment, with a signature behind its link: that of the payer, or one that belongs to another account. */
const signed = once(async () => {
  const p = await payment();
  const session = createPaySession({ link: p.facts.payLink, ...p.at });
  session.start();
  try {
    for (let i = 0; i < 600 && session.getSnapshot().proof.at !== 'ready'; i++) await new Promise((done) => setTimeout(done, 5));
    await session.signReceipt('Order 4711, for Mara');
    const { proof } = session.getSnapshot();
    if (proof.at !== 'signed') throw new Error('the receipt was not signed');
    return { p, link: proof.link };
  } finally {
    session.stop();
  }
});
/** The note was changed after the signature. */
const altered = async (): Promise<Paid> => {
  const { p, link } = await signed();
  const { receipt, proof } = decodeProofLink(link, p.at.deployment);
  if (proof === null) throw new Error('no signature');
  return { ...p, receiptLink: encodeProofLink(p.at.ports.page.origin, receipt, { ...proof, note: 'Order 4712' }, p.at.deployment) };
};
const SIGNED = {
  byPayer: once(async () => (({ p, link }) => checked({ ...p, receiptLink: link }))(await signed())),
  byAnother: once(async () => checked(await altered())),
  unread: once(async () => {
    const { p, link } = await signed();
    const status = (): Promise<never> => Promise.reject(new RouteError('HTTP', 'no answer', 503));
    return checked({ ...p, receiptLink: link }, { route: Object.assign(Object.create(p.at.ports.route) as Ports['route'], { status }) });
  }),
};

const failed = once(async (): Promise<ReceiptSnapshot> => {
  // Only a mistake of our own ends a check like this, so no simulation comes to it.
  const s = last(await RECEIPTS.paid());
  return { ...s, check: { at: 'failed', text: 'The check stopped, and nothing was concluded. Try again in a moment.' } };
});

/** One press of settle on the receipt that waits. */
const settle = once(async () => {
  const p = await paid({ settle: false });
  return { seen: await checked(p), views: await settled(p.at, [p.facts]), after: await checked(p) };
});
const settlingAt = (snapshot: SettleSnapshot, s: ReceiptSnapshot): Settling => ({ snapshot, pressed: [{ ...originalOf(s), state: s.invoice }], settle: nothing, pick: nothing, reset: nothing });
const viewOf = (seen: readonly SettleSnapshot[], at: SettleSnapshot['settle']['at']): SettleSnapshot => there(seen.find((s) => s.settle.at === at));

export async function cheated(wanted: (o: Original) => Wanted, fault?: Fault): Promise<{ original: ReceiptSnapshot; wanted: Wanted; forged: Forged; seen: ReceiptSnapshot[] }> {
  const p = await (fault ? paid() : payment());
  const original = last(await checked(p));
  const w = wanted(originalOf(original));
  const forged = forge(originalOf(original), w, { deployment: p.at.deployment, origin: p.at.ports.page.origin });
  if (fault) p.at.control.set(fault);
  return { original, wanted: w, forged, seen: await checked({ ...p, receiptLink: forged.at === 'changed' ? forged.receiptLink : p.receiptLink }) };
}

// ---- The screen ----

/** What the entries of /demo hand in stands here. */
const BESIDE = (): ReactNode => <p>Here stands the simulated wallet.</p>;
const OFFER = <p>Here stands the offer of an example.</p>;
type Shown = Partial<ReceiptScreenProps> & { name?: PageName };
/** Two seconds after the check. */
const nowOf = (s: ReceiptSnapshot | null | undefined): number | null => (s?.check.at === 'done' ? s.check.finishedAt + 2000 : null);
const cheat = (receipt: ReceiptSnapshot | null | undefined, fixed: Partial<Parameters<typeof TryToCheat>[0]> = {}): ReactNode => {
  if (receipt?.link.at !== 'ok') return null;
  const original = receipt.link;
  return <TryToCheat original={original} wanted={untouched(original)} forged={{ at: 'same' }} problem={null} result={null} onType={nothing} onLeave={nothing} onCheck={nothing} onPress={nothing} {...fixed} />;
};
const Screen = ({ name = 'demo/r', receipt = null, ...more }: Shown) => (
  <ReceiptScreen name={name} receipt={receipt} paste={null} last={null} now={nowOf(receipt)} settling={null} block={null} cheat={cheat(receipt)} onCheck={nothing} onPrint={nothing} {...more} />
);

const state = <T,>(name: string, made: () => Promise<T>, show: (value: T) => Shown): State => staged(name, made, (value) => <Screen {...show(value)} />);
const result = (name: string, made: () => Promise<ReceiptSnapshot[]>, which: (seen: ReceiptSnapshot[]) => ReceiptSnapshot = last): State => state(name, made, (seen) => ({ receipt: which(seen) }));
const paste = (typed = '', problem: string | null = null, other: NonNullable<ReceiptScreenProps['paste']>['other'] = null, deployed?: string | null): NonNullable<ReceiptScreenProps['paste']> => ({
  typed, problem, other, onType: nothing, onOpen: nothing, ...(deployed !== undefined && { deployed }),
});
const pasted = (name: string, change: (p: Paid) => string): State =>
  state(name, payment, (p) => {
    const typed = change(p);
    const found = readPasted(typed, p.at);
    return { beside: BESIDE, offer: OFFER, paste: paste(typed, found.at === 'refused' ? found.text : null, found.at === 'pay' ? { is: 'pay', href: found.href } : null) };
  });
const asked = (seen: readonly ReceiptSnapshot[], answers: number): ReceiptSnapshot => there(seen.findLast((s) => s.check.at === 'running' && s.check.asked.length === 5 && s.check.asked.filter((a) => a.at === 'answered').length === answers));
const cheating = (name: string, wanted: (o: Original) => Wanted, o: { fault?: Fault; is?: 'typed' | 'running' } = {}): State =>
  state(name, once(() => cheated(wanted, o.fault)), (c) => ({
    receipt: c.original,
    cheat: cheat(c.original, {
      wanted: c.wanted,
      forged: c.forged,
      problem: c.forged.at === 'problem' ? c.forged.text : null,
      result: o.is === 'typed' || c.forged.at !== 'changed' ? null : { receipt: o.is === 'running' ? there(c.seen[0]) : last(c.seen) },
    }),
  }));

/** What stands in the detail of the first Zcash check of a real receipt. */
export const BLOCKS: Record<string, BlockView> = {
  'real-block': { at: 'proven', height: BLOCK, sameHash: ['ZecBlock'], otherHash: [] },
  'real-block-asked': { at: 'asked' },
  'real-block-other-hash': { at: 'proven', height: BLOCK, sameHash: [], otherHash: ['ZecBlock'] },
  'real-block-refused': { at: 'refused' },
  'real-block-unread': { at: 'unread' },
};

export const STATES: State[] = [
  { name: 'static', element: <Screen name="r" /> },
  { name: 'paste', element: <Screen name="r" paste={paste('', null, null, null)} /> },
  { name: 'paste-deployed', element: <Screen name="r" paste={paste('', null, null, '0x')} /> },
  { name: 'paste-simulated', element: <Screen paste={paste()} beside={BESIDE} offer={OFFER} /> },
  pasted('paste-nothing', () => ''),
  pasted('paste-cut', (p) => p.receiptLink.slice(0, -20)),
  pasted('paste-pay', (p) => p.facts.payLink),
  state('paste-of-the-simulation', payment, (p) => ({ name: 'r', paste: paste(p.receiptLink, null, { is: 'simulated', href: p.receiptLink }) })),
  pasted('paste-rubbish', () => 'the receipt for January'),
  state('asked', RECEIPTS.paid, (seen) => ({ receipt: asked(seen, 0) })),
  state('answers', slowZcash, (seen) => ({ receipt: asked(seen, 2) })),
  result('paid', RECEIPTS.paid),
  result('real', RECEIPTS.real),
  result('real-refund-shielded', RECEIPTS.elsewhere),
  ...Object.entries(BLOCKS).map(([name, block]) => state(name, RECEIPTS.real, (seen) => ({ receipt: last(seen), block }))),
  state('again', RECEIPTS.oneSource, (seen) => ({ receipt: asked(seen, 0), last: last(seen) })),
  result('signed', SIGNED.byPayer),
  state('signed-asked', SIGNED.byPayer, (seen) => ({ receipt: asked(seen, 0) })),
  result('signed-by-another', SIGNED.byAnother),
  result('signed-unread', SIGNED.unread, looking),
  result('one-source', RECEIPTS.oneSource),
  result('no-source', RECEIPTS.noSource, looking),
  result('one-node', RECEIPTS.oneNode),
  result('nodes-differ', RECEIPTS.nodesDiffer),
  result('not-final', RECEIPTS.notFinal, looking),
  result('transparent', RECEIPTS.transparent),
  result('late', RECEIPTS.late),
  result('part', RECEIPTS.part),
  result('overpaid', RECEIPTS.overpaid),
  result('in-progress', RECEIPTS.inProgress, looking),
  state('in-progress-looking', RECEIPTS.inProgress, (seen) => ({ receipt: looking(seen), now: looking(seen).nextCheckAt })),
  result('in-progress-stopped', RECEIPTS.inProgress),
  result('short', RECEIPTS.short, looking),
  result('refunded', RECEIPTS.refunded),
  result('route-failed', RECEIPTS.routeFailed),
  result('no-record', RECEIPTS.noRecord, looking),
  result('route-down', RECEIPTS.routeDown, looking),
  state('waits', settle, ({ seen, views }) => ({ receipt: looking(seen), settling: settlingAt(there(views[0]), looking(seen)) })),
  state('waits-no-wallet', settle, ({ seen, views }) => ({ receipt: looking(seen), settling: settlingAt({ ...there(views[0]), wallets: [], picked: null }, looking(seen)) })),
  state('waits-choose', once(async () => {
    const p = await arrived();
    return { seen: await checked(p), views: await settled(p.at, [], twoWallets(p.at.ports)) };
  }), ({ seen, views }) => ({ receipt: looking(seen), settling: settlingAt(there(views[0]), looking(seen)) })),
  state('settle-wallet', settle, ({ seen, views }) => ({ receipt: looking(seen), settling: settlingAt(viewOf(views, 'wallet'), looking(seen)) })),
  state('settle-confirming', settle, ({ seen, views }) => ({ receipt: looking(seen), settling: settlingAt(viewOf(views, 'confirming'), looking(seen)) })),
  state('settle-checks', settle, ({ seen, views, after }) => ({ receipt: asked(after, 0), last: last(seen), settling: settlingAt(viewOf(views, 'done'), last(after)) })),
  state('settle-done', settle, ({ views, after }) => ({ receipt: last(after), settling: settlingAt(viewOf(views, 'done'), last(after)) })),
  state('failed', failed, (receipt) => ({ receipt })),
  state('failed-at-the-wallet', once(async () => ({ receipt: await failed(), views: (await settle()).views })), ({ receipt, views }) => ({ receipt, settling: settlingAt({ ...viewOf(views, 'wallet'), settling: [originalOf(receipt).invoiceId] }, receipt) })),
  cheating('cheat-typed', () => ({ change: 'amount', typed: '48.51' }), { is: 'typed' }),
  cheating('cheat-running', tenTimes, { is: 'running' }),
  cheating('cheat-amount', tenTimes),
  cheating('cheat-payee', () => ({ change: 'payee' })),
  cheating('cheat-expiry', () => ({ change: 'expiry' })),
  cheating('cheat-zero', () => ({ change: 'amount', typed: '0' })),
  cheating('cheat-words', () => ({ change: 'amount', typed: '1,000' })),
  cheating('cheat-unread', tenTimes, { fault: 'route-unreachable' }),
];
