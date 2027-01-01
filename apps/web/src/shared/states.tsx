// Every state of the shared parts on a sheet as it will stand, for /_states#shared/<name>. The sessions made the snapshots
// (stages.ts). Where the simulation cannot reach a state, one that it can reach is changed in the one point named there.
import { whatIf, type Asked, type BookSnapshot, type PaySnapshot, type ReceiptSnapshot, type SettleSnapshot } from '@payeeonly/session';
import { BNB_NODES } from '@zecpay/core';
import { useEffect, useState, type ReactNode } from 'react';
import { deskFor, type Desk } from '../demo/desk.ts';
import { copyText } from '../ground/copy.ts';
import { DEPLOYMENT } from '../ground/deployment.ts';
import { ROUTE_STATUS_PAGE, bnbTx, zcashTx } from '../ground/links.ts';
import { inUsdt, moment, shownReference, usdt } from '../ground/format.ts';
import { World, useWorld } from '../ground/world.tsx';
import { Action, Address, Beside, Body, Button, Copy, Mark, Row, Sheet, Steps, Terms } from '../kit/index.ts';
import type { PageName } from '../pages.ts';
import { Everyone, PageFrame, Settle, SixChecks, Standing, headOf, settlesHere, stepsOf, useSettling, type SettleRequest, type Settling } from './index.ts';
import { once, staged, there, type State } from './staged.tsx';
import { checked, paid, paidElsewhere, settled, twoWallets, unclear, waiting, type Paid, type Stage } from './stages.ts';

type Entry = BookSnapshot['entries'][number];

// ---- What the sessions make, once for all states that show it ----

const payment = once(() => paid());
const refunded = once(() => paid({ fault: 'route-refund' }));
const failed = once(() => paid({ fault: 'route-failure' }));
const short = once(() => paid({ fault: 'route-short' }));
/** Sent eight minutes before midnight, so that the money arrives on another day. */
const overnight = once(() => paid({ startsAt: Date.UTC(2027, 0, 3, 23, 54) }));
const lost = once(() => paid({ settle: false }));

const receipt = once(async () => checked(await payment()));
const waits = once(async () => checked(await lost()));
const oneSource = once(async () => {
  const p = await payment();
  p.at.control.set('zcash-second-down');
  try {
    return await checked(p);
  } finally {
    p.at.control.clear('zcash-second-down');
  }
});
const nobody = once(async () => {
  const p = await payment();
  p.at.control.set('zcash-down');
  try {
    return await checked(p);
  } finally {
    p.at.control.clear('zcash-down');
  }
});
const cheated = once(async () => {
  const p = await payment();
  const link = (await receipt()).at(-1)?.link;
  if (link?.at !== 'ok') throw new Error('no receipt');
  const { receiptLink } = whatIf(link, { amount: link.terms.amount * 2n }, { deployment: p.at.deployment, origin: p.at.ports.page.origin });
  return checked({ at: p.at, receiptLink });
});

const one = once(async () => {
  const w = await waiting(1, 1);
  const list = await w.list();
  return { list, seen: await settled(w.at, list), after: await w.list() };
});
const three = once(async () => {
  const w = await waiting(3);
  const list = await w.list();
  const those = list.filter((e) => (e.state?.pending ?? 0n) > 0n);
  return { list, those, seen: await settled(w.at, those), after: await w.list() };
});
const overtaken = once(async () => {
  const w = await waiting(3);
  const list = await w.list();
  const those = list.filter((e) => (e.state?.pending ?? 0n) > 0n);
  w.at.control.set('settled-by-other');
  return { those, seen: await settled(w.at, those), after: await w.list() };
});
const nine = once(async () => {
  const w = await waiting(9, 9);
  const those = await w.list();
  return { those, seen: await settled(w.at, those), after: await w.list() };
});
const fifty = once(async () => {
  const w = await waiting(52, 52);
  return { list: await w.list(), seen: [(await settled(w.at, [])).at(0)] };
});
const troubled = (fault: 'evm-declined' | 'evm-no-hash' | 'evm-absent' | 'settled-by-other') =>
  once(async () => {
    const w = await waiting(1, 1);
    const list = await w.list();
    w.at.control.set(fault);
    return { list, seen: await settled(w.at, list), after: await w.list() };
  });
const declined = troubled('evm-declined');
const noHash = troubled('evm-no-hash');
const absent = troubled('evm-absent');
const before = troubled('settled-by-other');
/** The transaction is sent, and BNB Chain does not say what became of it. */
const unconfirmed = once(async () => {
  const w = await waiting(1, 1);
  const list = await w.list();
  const waitForTransactionReceipt = (): Promise<never> => Promise.reject(new Error('no answer'));
  return { list, seen: await settled(w.at, list, { bnb: { ...w.at.ports.bnb, waitForTransactionReceipt } }) };
});
const choosing = once(async () => {
  const w = await waiting(1, 1);
  const list = await w.list();
  return { list, seen: await settled(w.at, [], twoWallets(w.at.ports)) };
});

// ---- The sheets ----

const terms = ({ terms: t }: SettleRequest | Paid['facts'], simulated = true): ReactNode => (
  <Terms
    reference={shownReference(t.reference, simulated)}
    amount={usdt(t.amount)}
    unit="USDT"
    on="on BNB Chain"
    crossed="drawn"
    facts={[
      { name: "The payee's wallet", value: <Address address={t.payee} name="The payee's wallet" copy={copyText} /> },
      { name: 'Expires', value: moment(Number(t.expiry) * 1000) },
    ]}
  />
);

const Framed = ({ name, says, children }: { name: PageName; says: string; children: ReactNode }) => (
  <PageFrame name={name}>
    <Beside text={<p className="text-lead text-ink-2">{says}</p>}>{children}</Beside>
  </PageFrame>
);

function Payment({ s, name = 'demo/pay' }: { s: PaySnapshot | null; name?: PageName }) {
  const link = s?.link.at === 'ok' ? s.link : null;
  const sent = s?.pay.at === 'sent' ? s.pay : null;
  const head = sent && headOf(sent);
  return (
    <Framed name={name} says="The steps, the word at the head of the sheet and the band.">
      <Sheet level={1} title="Request" state={head && <Mark state={head.mark}>{head.word}</Mark>} band={<Everyone payment={s} />}>
        {link && terms(link)}
        {sent && (
          <Body view="steps">
            <Steps name="The five steps of the payment" steps={stepsOf(sent)} />
          </Body>
        )}
        <Action>
          {sent ? (
            <Copy text={sent.receiptLink} copy={copyText} kind="gold" wide>
              Copy the receipt link
            </Copy>
          ) : (
            'Here stands the main action'
          )}
        </Action>
      </Sheet>
    </Framed>
  );
}

const fixed = (snapshot: SettleSnapshot, pressed: readonly SettleRequest[] = []): Settling => ({ snapshot, pressed, settle: () => {}, pick: () => {}, reset: () => {} });

const HEAD = { idle: ['now', 'Checking'], running: ['now', 'Checking'], done: ['done', 'Checked'], failed: ['unknown', 'Not checked'] } as const;

function Receipt({ s, settling = null, name = 'demo/r' }: { s: ReceiptSnapshot | null; settling?: Settling | null; name?: PageName }) {
  const link = s?.link.at === 'ok' ? s.link : null;
  const check = s?.check;
  const [mark, word] = HEAD[check?.at ?? 'idle'];
  const what = link && ({ on: 'r', request: { ...link, state: s?.invoice ?? null } } as const);
  return (
    <PageFrame name={name}>
      <Sheet level={1} title="Receipt" state={<Mark state={mark}>{word}</Mark>} band={<Everyone receipt={s} />}>
        <Row>
          <p className="text-section">{check?.at === 'done' ? check.words.headline : check?.at === 'failed' ? 'Could not check' : 'Being checked'}</p>
        </Row>
        {link && terms(link)}
        {what && settlesHere({ at: settling, ...what }) ? (
          <Settle at={settling} {...what} />
        ) : (
          <Row>
            <Button kind="outline">Check again</Button>
          </Row>
        )}
        <SixChecks receipt={s} />
      </Sheet>
    </PageFrame>
  );
}

/** One request on the sheet of a receipt or of the list, with the button where the main action stands. */
const One = ({ at, request, on = 'requests' }: { at: Settling | null; request: Entry; on?: 'requests' | 'r' }) => (
  <Framed name={on === 'r' ? 'demo/r' : 'demo/requests'} says="Where the money of one request waits.">
    <Sheet level={1} title="Request" state={<Mark state={(request.state?.pending ?? 0n) > 0n ? 'partway' : 'done'}>{(request.state?.pending ?? 0n) > 0n ? 'Arrived' : 'Paid'}</Mark>}>
      {terms(request)}
      <Settle at={at} on={on} request={request} />
      <Row>What stands under it</Row>
    </Sheet>
  </Framed>
);

/** `open`: the sheet of one of them stands beside the list, as on /requests, and settles as well. */
const All = ({ at, list, open }: { at: Settling | null; list: readonly Entry[]; open?: Entry | undefined }) => (
  <Framed name="demo/requests" says="All that wait, above the list.">
    <div className="grid gap-6">
      <h1 className="text-section">Your requests</h1>
      <Settle at={at} on="requests" requests={list} />
      <ul>
        {list.slice(0, 9).map((e) => (
          <li key={e.invoiceId} className="flex flex-wrap justify-between gap-x-4 border-t border-line py-3">
            <span>{shownReference(e.terms.reference, true)}</span>
            <span>{inUsdt(e.terms.amount)}</span>
          </li>
        ))}
      </ul>
      {open && (
        <Sheet title="Request">
          {terms(open)}
          <Settle at={at} kind="outline" on="requests" request={open} />
        </Sheet>
      )}
    </div>
  </Framed>
);

/** A settle that runs, over a wallet that waits for the person. */
function Live({ several }: { several: boolean }) {
  const [world, setWorld] = useState<{ made: Awaited<ReturnType<typeof liveWorld>> } | null>(null);
  useEffect(() => void liveWorld(several ? 3 : 1).then((made) => setWorld({ made })), []);
  return (
    world && (
      <World make={() => world.made.world}>
        <Running {...world.made} several={several} />
      </World>
    )
  );
}
async function liveWorld(count: number) {
  const { at, list } = await waiting(count, count);
  const { ports, desk } = deskFor(at);
  return { world: { ...at, ports }, desk, list, first: await list() };
}
function Running({ list, first, desk, several }: { list: () => Promise<Entry[]>; first: Entry[]; desk: Desk; several: boolean }) {
  const [entries, setEntries] = useState(first);
  const [asks, setAsks] = useState(false);
  const world = useWorld();
  const at = useSettling(() => void list().then(setEntries));
  useEffect(() => desk.subscribe(() => setAsks(desk.question() !== null)), [world]);
  const [request] = entries;
  return (
    <>
      {several ? <All at={at} list={entries} open={request} /> : request && <One at={at} request={request} />}
      {asks && (
        <aside aria-label="The simulated wallet" className="px-frame flex gap-3 py-4">
          <Button onPress={() => desk.answer(true)}>Approve</Button>
          <Button kind="outline" onPress={() => desk.answer(false)}>
            Decline
          </Button>
        </aside>
      )}
    </>
  );
}

// ---- The states ----

const stage = (name: string, made: () => Promise<Paid>, at: Stage): State => staged(name, made, (p) => <Payment s={there(p.stages.get(at))} />);
/** The view of a settle, from the snapshots of one press. */
const at = (seen: ReadonlyArray<SettleSnapshot | undefined>, view: SettleSnapshot['settle']['at']): SettleSnapshot => there(seen.findLast((s) => s?.settle.at === view));
const askedIn = ({ check }: ReceiptSnapshot): readonly Asked[] => ('asked' in check ? check.asked : []);
/** A check that has asked everybody it asks, with `count` answers so far. The end of the same check says how many that are. */
const answered = (seen: readonly ReceiptSnapshot[], count: number): ReceiptSnapshot =>
  there(seen.findLast((s) => s.check.at === 'running' && askedIn(s).length === askedIn(there(seen.at(-1))).length && askedIn(s).filter((a) => a.at === 'answered').length === count));

const PAYMENTS: State[] = [
  { name: 'payment-static', element: <Payment s={null} name="pay" /> },
  staged('payment-ready', payment, (p) => <Payment s={p.ready} />),
  staged('payment-wallet', payment, (p) => <Payment s={p.wallet} />),
  stage('payment-sent', payment, 'sent'),
  stage('payment-seen', payment, 'seen'),
  stage('payment-converting', payment, 'converting'),
  // The reading ends after LIMITS.trackLimitMs: only `polling` differs.
  staged('payment-not-looking', payment, (p) => {
    const s = there(p.stages.get('converting'));
    return <Payment s={s.pay.at === 'sent' ? { ...s, pay: { ...s.pay, track: { ...s.pay.track, polling: false } } } : s} />;
  }),
  stage('payment-delivered', payment, 'delivered'),
  stage('payment-settled', payment, 'settled'),
  stage('payment-overnight', overnight, 'settled'),
  stage('payment-refunded', refunded, 'refunded'),
  stage('payment-failed', failed, 'failed'),
  stage('payment-short', short, 'short'),
  staged('payment-unread', once(unclear), (s) => <Payment s={s} />),
  staged('payment-elsewhere', once(() => paidElsewhere(true)), (s) => <Payment s={s} />),
  staged('payment-elsewhere-waits', once(() => paidElsewhere(false)), (s) => <Payment s={s} />),
];

/** The names and links of the real sources, on the hashes of the simulation. */
function real(s: ReceiptSnapshot): ReceiptSnapshot {
  if (s.check.at !== 'done' || s.link.at !== 'ok') return s;
  const link = s.link;
  // Two nodes answer, and the link to a block explorer stands once.
  const nodes = BNB_NODES.slice(0, 2).map(({ operator }, i) => ({ name: `BNB Chain, ${operator}`, url: i === 0 ? bnbTx(`0x${link.zcashTxid}`) : null }));
  const names: Partial<Record<string, ReadonlyArray<{ name: string; url: string | null }>>> = {
    route: [{ name: 'The route, NEAR Intents', url: ROUTE_STATUS_PAGE }],
    'zcash-a': [{ name: 'ZecBlock', url: zcashTx(link.zcashTxid) }],
    'zcash-b': [{ name: 'Blockchair', url: zcashTx(link.zcashTxid) }],
    'bnb-transfer': nodes,
    settlement: nodes,
  };
  // The library's sentence for two sources that agree.
  const statement = 'Zcash details on this page come from ZecBlock and Blockchair, public services run by others; the page compared their answers and did not check the Zcash chain itself.';
  const result = { ...s.check.result, trust: { ...s.check.result.trust, statement } };
  return { ...s, simulated: false, check: { ...s.check, result, words: { ...s.check.words, checks: s.check.words.checks.map((c) => ({ ...c, sources: c.sources.map((x, i) => ({ ...x, ...names[c.id]?.[i] })) })) } } };
}

const RECEIPTS: State[] = [
  { name: 'receipt-static', element: <Receipt s={null} name="r" /> },
  staged('receipt-asked', receipt, (seen) => <Receipt s={answered(seen, 0)} />),
  staged('receipt-answers', receipt, (seen) => <Receipt s={answered(seen, 2)} />),
  staged('receipt-done', receipt, (seen) => <Receipt s={there(seen.at(-1))} />),
  staged('receipt-links', receipt, (seen) => <Receipt s={real(there(seen.at(-1)))} name="r" />),
  staged('receipt-one-source', oneSource, (seen) => <Receipt s={there(seen.at(-1))} />),
  staged('receipt-no-source', nobody, (seen) => <Receipt s={there(seen.at(-1))} />),
  staged('receipt-cheated', cheated, (seen) => <Receipt s={there(seen.at(-1))} />),
  staged('receipt-refunded', once(async () => checked(await refunded())), (seen) => <Receipt s={there(seen.at(-1))} />),
  staged('receipt-in-progress', once(async () => checked(await short())), (seen) => <Receipt s={there(seen.at(-1))} />),
  staged('receipt-waits', once(async () => ({ seen: await waits(), settle: (await one()).seen })), ({ seen, settle }) => <Receipt s={there(seen.at(-1))} settling={fixed(at(settle.slice(0, 1), 'idle'))} />),
  // Only a mistake of our own ends a check like this.
  staged('receipt-failed', receipt, (seen) => <Receipt s={{ ...there(seen.at(-1)), check: { at: 'failed', text: 'The check stopped, and nothing was concluded. Try again in a moment.' } }} />),
];

const first = ({ list }: { list: Entry[] }): Entry => there(list[0]);
const SETTLES: State[] = [
  staged('settle-no-wallet', absent, (m) => <One at={fixed(there(m.seen[0]))} request={first(m)} />),
  staged('settle-no-wallet-receipt', absent, (m) => <One at={fixed(there(m.seen[0]))} request={first(m)} on="r" />),
  staged('settle-choose', choosing, (m) => <One at={fixed(there(m.seen[0]))} request={first(m)} />),
  staged('settle-chosen', choosing, (m) => {
    const s = there(m.seen[0]);
    return <One at={fixed({ ...s, picked: s.wallets[0]?.id ?? null })} request={first(m)} />;
  }),
  staged('settle-idle', one, (m) => <One at={fixed(there(m.seen[0]))} request={first(m)} />),
  staged('settle-declined', declined, (m) => <One at={fixed(there(m.seen.at(-1)), m.list)} request={first(m)} />),
  staged('settle-overtaken', before, (m) => <One at={fixed(there(m.seen.at(-1)), m.list)} request={there(m.after[0])} />),
  staged('settle-other', three, (m) => <One at={fixed({ ...at(m.seen, 'wallet'), settling: [there(m.those[1]).invoiceId] }, [there(m.those[1])])} request={there(m.those[0])} />),
  staged('settle-preparing', one, (m) => <One at={fixed(at(m.seen, 'preparing'), m.list)} request={first(m)} />),
  staged('settle-wallet', one, (m) => <One at={fixed(at(m.seen, 'wallet'), m.list)} request={first(m)} />),
  staged('settle-confirming', one, (m) => <One at={fixed(at(m.seen, 'confirming'), m.list)} request={first(m)} />),
  staged('settle-confirming-link', one, (m) => <One at={fixed({ ...at(m.seen, 'confirming'), simulated: false }, m.list)} request={first(m)} />),
  staged('settle-done', one, (m) => <One at={fixed(at(m.seen, 'done'), m.list)} request={there(m.after[0])} />),
  staged('settle-unclear', noHash, (m) => <One at={fixed(at(m.seen, 'unclear'), m.list)} request={first(m)} />),
  staged('settle-unclear-hash', unconfirmed, (m) => <One at={fixed({ ...at(m.seen, 'unclear'), simulated: false }, m.list)} request={first(m)} />),
  staged('settle-all', three, (m) => <All at={fixed(there(m.seen[0]))} list={m.list} />),
  staged('settle-all-declined', once(async () => ({ m: await three(), d: await declined() })), ({ m, d }) => <All at={fixed(there(d.seen.at(-1)), m.those)} list={m.list} />),
  staged('settle-all-wallet', three, (m) => <All at={fixed(at(m.seen, 'wallet'), m.those)} list={m.list} />),
  staged('settle-all-confirming', three, (m) => <All at={fixed(at(m.seen, 'confirming'), m.those)} list={m.list} />),
  staged('settle-all-done', three, (m) => <All at={fixed(at(m.seen, 'done'), m.those)} list={m.after} />),
  staged('settle-all-overtaken', overtaken, (m) => <All at={fixed(at(m.seen, 'done'), m.those)} list={m.after} />),
  staged('settle-all-nine', nine, (m) => <All at={fixed(at(m.seen, 'done'), m.those)} list={m.after} />),
  staged('settle-all-fifty', fifty, (m) => <All at={fixed(there(m.seen[0]))} list={m.list} />),
  { name: 'settle-live', element: <Live several={false} /> },
  { name: 'settle-live-all', element: <Live several /> },
];

const Standings = ({ deployed }: { deployed: string | null }) => (
  <Framed name="pay" says="What is said of the contracts where somebody commits money.">
    <Sheet level={1} title="Under the main action">
      <Action>
        <Button kind="gold" wide>
          Pay from shielded ZEC
        </Button>
        <Standing simulated={false} deployed={deployed} />
      </Action>
      <Row>
        <Standing simulated={false} deployed={deployed} />
      </Row>
    </Sheet>
  </Framed>
);

export const STATES: State[] = [
  ...PAYMENTS,
  ...RECEIPTS,
  ...SETTLES,
  { name: 'standing-not-deployed', element: <Standings deployed={null} /> },
  { name: 'standing-deployed', element: <Standings deployed={DEPLOYMENT.factory} /> },
  { name: 'frame-index', element: <PageFrame name="index"><h1 className="text-headline">The landing page</h1></PageFrame> },
  { name: 'frame-simulated', element: <PageFrame name="demo/new" band="This is a simulation."><h1 className="text-headline">A simulated page</h1></PageFrame> },
];
