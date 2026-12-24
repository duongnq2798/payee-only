import type { ReactNode } from 'react';
import { copyText } from '../ground/copy.ts';
import { inUsdt, moment, shownReference, usdt } from '../ground/format.ts';
import { Action, Address, Amount, Band, Body, Button, Face, Facts, Field, Fields, Holding, InPlace, Machine, Mark, Row, Sheet, Steps, TabPanel, Tabs, Terms, type Tab } from '../kit/index.ts';
import { WAYS_IN } from '../shared/simulation.ts';
import { Stays } from '../shared/Stays.tsx';
import { CHECKS, FIRST, NOT_CHECKED, NOT_PAID } from './first.ts';
import { heroView, type HeroSnapshot, type ShownBand, type ViewId } from './hero.ts';
import type { HeroActions } from './useHero.ts';

const TABS: readonly Tab[] = [
  { id: 'payee', title: 'The payee asks', text: 'An exact amount, and an address that can pay only the payee' },
  { id: 'payer', title: 'The payer pays', text: 'From shielded ZEC, by approving one payment' },
  { id: 'anyone', title: 'Anyone checks', text: 'Six checks on public data, without a wallet' },
];
const PANEL = 'example';

/** The three views stand in one place, so the sheet is as high as the highest of them, whichever is shown. They fade by
 *  transitions: a press in the middle of one turns it around from where it is. */
const View = ({ shown, children }: { shown: boolean; children: ReactNode }) => (
  <div
    inert={!shown}
    aria-hidden={!shown || undefined}
    className={`col-start-1 row-start-1 flex min-w-0 flex-col transition-[opacity,visibility] ${shown ? 'delay-80 duration-160' : 'invisible opacity-0 duration-80'}`}
  >
    {children}
  </div>
);

/** The words of the state follow each other while the example runs. Their place is as wide as the widest: nothing beside or
 *  around them moves, and a word is a new one, not an old one that jumped. */
const State = ({ state }: Pick<ReturnType<typeof heroView>, 'state'>) => (
  <InPlace room={<Mark state="done">Could not load</Mark>}>
    {state && (
      <div key={state.word} className="flex justify-end">
        <Mark state={state.mark}>{state.word}</Mark>
      </div>
    )}
  </InPlace>
);

interface HeroProps {
  snapshot: HeroSnapshot;
  actions: HeroActions;
}

function RequestView({ snapshot, actions, problems }: HeroProps & { problems: ReturnType<typeof heroView>['problems'] }) {
  const { typed, crossed, looked } = snapshot;
  const fixed = crossed !== 'no';
  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        actions.press('fix');
      }}
    >
      {/* Enter in a field presses the main action, which stands under the three views and not in this form. */}
      <button type="submit" hidden />
      <Face crossed={crossed}>
        <Fields>
          <Field kind="text" label="Reference" hint="What it is for. The payer reads it" value={typed.reference} onChange={(v) => actions.type('reference', v)} onLeave={actions.leave} problem={problems.reference} fixed={fixed} />
          <Field kind="amount" label="Amount" value={typed.amount} onChange={(v) => actions.type('amount', v)} onLeave={actions.leave} problem={problems.amount} unit="USDT" on="on BNB Chain" fixed={fixed} />
        </Fields>
      </Face>
      <Row>
        <Fields>
          <Field kind="address" label="The payee's wallet" hint="Money moves only here" value={typed.payee} onChange={(v) => actions.type('payee', v)} onLeave={actions.leave} problem={problems.payee} fixed={fixed} />
          <Field kind="moment" label="Expires, in UTC" value={typed.expiry} onChange={(v) => actions.type('expiry', v)} onLeave={actions.leave} problem={problems.expiry} fixed={fixed} />
        </Fields>
      </Row>
      <Row name="Address of this request">
        {/* An address is a block. Its placeholder has to be one too, or its bars stand some pixels lower than the characters. */}
        <div className="grid min-h-[3.25rem] content-start [&_.holding>:first-child]:grid">
          {looked === null ? (
            <Holding name="Being computed" like={<Address address={FIRST.address} whole />} />
          ) : looked.address ? (
            <Address address={looked.address} whole />
          ) : (
            <p className="text-small text-ink-2">It appears again as soon as the terms are right.</p>
          )}
        </div>
        {/* A phone has room for the reason: there the sheet is as high as the six checks. */}
        <p className="mt-3 text-small text-ink-2 @min-[29rem]:hidden">It follows from the terms above. One cent more is another address.</p>
      </Row>
    </form>
  );
}

const TermsOf = ({ snapshot: { typed, looked } }: { snapshot: HeroSnapshot }) => (
  <Terms
    reference={shownReference(looked?.reference ?? typed.reference, true)}
    amount={looked?.amount ? usdt(looked.amount) : typed.amount}
    unit="USDT"
    on="on BNB Chain"
    crossed="drawn"
    facts={[
      { name: "The payee's wallet", value: <Address address={typed.payee} name="The payee's wallet" copy={copyText} /> },
      { name: 'Expires', value: moment(Date.parse(`${typed.expiry}Z`)) },
    ]}
  />
);

const Quote = ({ snapshot: { pay, typed, looked } }: { snapshot: HeroSnapshot }) => (
  <Facts
    as="columns"
    facts={[
      { name: 'You send', value: pay?.zat ? <Amount size="lead" value={pay.zat} unit="ZEC" token="zec" /> : <Holding name="Being read" like="0.0692 ZEC" /> },
      { name: 'The payee receives exactly', value: <Amount size="lead" value={looked?.amount ? usdt(looked.amount) : typed.amount} unit="USDT" token="usdt" /> },
      { name: 'Refund address', value: pay?.refund ? <Address address={pay.refund} name="Refund address" copy={copyText} /> : <Holding name="Being read" like="t1Simu…2fSL" /> },
      { name: 'Its history', value: pay?.history ? <Mark state={pay.history.mark}>{pay.history.word}</Mark> : <Holding name="Being read" like="No public history seen" /> },
    ]}
  />
);

const PaymentView = ({ snapshot }: { snapshot: HeroSnapshot }) => {
  const steps = snapshot.pay?.sent?.steps;
  const quote = <Quote snapshot={snapshot} />;
  return (
    <>
      <TermsOf snapshot={snapshot} />
      <Body view={steps ? 'steps' : 'quote'} room={quote}>
        {steps ? <Steps name="The five steps of the payment" steps={steps} /> : quote}
      </Body>
      <Stays />
    </>
  );
};

/** The checks as short rows, like the five steps: the whole table, with what was expected and found, is on the page of a receipt. */
const ReceiptView = ({ snapshot: { receipt, looked, typed } }: { snapshot: HeroSnapshot }) => {
  const done = receipt?.done;
  return (
    <>
      <Face crossed="drawn">
        <p className="text-title">{done?.headline ?? <Holding name="Being checked" like="Paid on time from shielded funds" />}</p>
        <p>
          {looked?.amount ? inUsdt(looked.amount) : `${typed.amount} USDT`} <Machine>{shownReference(looked?.reference ?? typed.reference, true)}</Machine>
        </p>
        <p className="text-small text-ink-2">{done?.arrived ? `Arrived ${moment(done.arrived)}` : <Holding name="Being checked" like="Arrived 4 Jan 2027, 09:08 UTC" />}</p>
      </Face>
      <Row>
        {/* The words of a result differ in length, and the text beside them must not wrap in another way. */}
        <div className="text-small text-pretty [&_.step-at]:min-w-[3.5rem] [&_.step-at]:justify-end [&_.step-at]:text-right [&_.step-at]:leading-[1.25rem] [&_li]:py-1">
          <Steps name="Six checks on public data" steps={receipt?.steps ?? CHECKS.map((text) => ({ mark: 'waiting', word: 'Waiting', text }))} />
        </div>
      </Row>
    </>
  );
};

/** What everyone can see. An address in it can be seen whole and copied. */
const Everyone = ({ band: { title, facts } }: { band: ShownBand }) => (
  <Band title={title} facts={facts.map(({ address, value, ...cell }) => ({ ...cell, value: address === undefined ? value : <Address address={address} name={cell.name} copy={copyText} /> }))} />
);

export function Hero({ snapshot, actions }: HeroProps) {
  const { title, state, problems, action } = heroView(snapshot);
  const { view } = snapshot;
  return (
    <div className="grid gap-x-12 gap-y-8 min-[60rem]:grid-cols-2 min-[60rem]:gap-y-12 min-[60rem]:grid-rows-[auto_1fr]">
      <div>
        <h1 className="text-headline">
          Request USDT, <span className="min-[48rem]:whitespace-nowrap">get paid from</span> <span className="min-[48rem]:whitespace-nowrap">shielded ZEC</span>
        </h1>
        <p className="mt-4 max-w-text text-lead min-[60rem]:mt-6">Send a link for an exact amount on BNB Chain. The payer approves one payment in Noir Wallet. Anyone can check the receipt.</p>
        <p className="mt-3 max-w-text">The payment reveals no balance, shielded history or shielded address of the payer.</p>
        <p className="mt-6 grid gap-3 min-[29rem]:flex min-[29rem]:flex-wrap min-[60rem]:mt-8">
          {WAYS_IN.map(({ href, text }, i) => (
            <Button key={href} kind={i === 0 ? 'ink' : 'outline'} href={href}>
              {text}
            </Button>
          ))}
        </p>
      </div>
      <div>
        <Tabs name="One request, three people" tabs={TABS} selected={view} onSelect={(id) => actions.select(id as ViewId)} panel={PANEL} />
      </div>
      <div translate="no" onFocus={actions.touch} onPointerDown={actions.touch} className="max-[24rem]:[&_.sheet-head]:min-h-[4.5rem] -mt-4 min-w-0 min-[60rem]:col-start-2 min-[60rem]:row-span-2 min-[60rem]:row-start-1 min-[60rem]:mt-0">
        <TabPanel id={PANEL} selected={view}>
          <Sheet title={title} state={<State state={state} />} band={<Everyone band={view === 'anyone' ? (snapshot.receipt?.band ?? NOT_CHECKED) : (snapshot.pay?.band ?? NOT_PAID)} />}>
            <div className="grid">
              <View shown={view === 'payee'}>
                <RequestView snapshot={snapshot} actions={actions} problems={problems} />
              </View>
              <View shown={view === 'payer'}>
                <PaymentView snapshot={snapshot} />
              </View>
              <View shown={view === 'anyone'}>
                <ReceiptView snapshot={snapshot} />
              </View>
            </div>
            {/* The button changes in its place. The second click of a double one was meant for the button before. */}
            <div onClickCapture={(e) => e.detail > 1 && e.stopPropagation()}>
              <Action note={snapshot.failed ? 'The example did not load. Check your internet connection, then try again.' : 'Example. Nothing is sent.'}>
                <Button kind={action.kind} wide busy={action.busy !== null} busyWord={action.busy ?? undefined} onPress={() => actions.press(action.press)}>
                  {action.text}
                </Button>
              </Action>
            </div>
          </Sheet>
        </TabPanel>
      </div>
    </div>
  );
}
