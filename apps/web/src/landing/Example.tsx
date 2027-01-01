import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { copyText } from '../ground/copy.ts';
import { inUsdt, moment, shownReference, usdt } from '../ground/format.ts';
import { Action, Address, Amount, Body, Button, Face, Facts, Field, Fields, Holding, InPlace, Machine, Mark, Row, Sheet, Steps, TabPanel, Tabs, Terms, type Tab } from '../kit/index.ts';
import { Kept, Written } from '../shared/Kept.tsx';
import { WAYS_IN } from '../shared/simulation.ts';
import { pathOf } from '../pages.ts';
import { Stays } from '../shared/Stays.tsx';
import { NEWEST_RECEIPT } from './facts.ts';
import { CHECKS, FIRST } from './first.ts';
import { runView, type RunSnapshot, type ViewId } from './run.ts';
import type { RunActions } from './useRun.ts';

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
    className="walk-view"
  >
    {children}
  </div>
);

/** The words of the state follow each other while the example runs. Their place is as wide as the widest: nothing beside or
 *  around them moves, and a word is a new one, not an old one that jumped. */
const State = ({ state }: Pick<ReturnType<typeof runView>, 'state'>) => (
  <InPlace room={<Mark state="done">Could not load</Mark>}>
    {state && (
      <div key={state.word} className="flex justify-end">
        <Mark state={state.mark}>{state.word}</Mark>
      </div>
    )}
  </InPlace>
);

interface RunProps {
  snapshot: RunSnapshot;
  actions: RunActions;
}

function RequestView({ snapshot, actions, problems }: RunProps & { problems: ReturnType<typeof runView>['problems'] }) {
  const { typed, crossed, looked } = snapshot;
  const fixed = crossed !== 'no';
  return (
    <form
      noValidate
      className="walk-form"
      data-hollow={snapshot.pay?.sent?.settled !== true || undefined}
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
        <div className="walk-address">
          {looked === null ? (
            <Holding name="Being computed" like={<Address address={FIRST.address} whole />} />
          ) : looked.address ? (
            <Address address={looked.address} whole />
          ) : (
            <p className="text-small text-ink-2">It appears again as soon as the terms are right.</p>
          )}
        </div>
        <p className="mt-3 text-small text-ink-2">It follows from the terms above. One cent more is another address.</p>
      </Row>
    </form>
  );
}

const TermsOf = ({ snapshot: { typed, looked, pay } }: { snapshot: RunSnapshot }) => (
  <Terms
    reference={shownReference(looked?.reference ?? typed.reference, true)}
    amount={looked?.amount ? usdt(looked.amount) : typed.amount}
    unit="USDT"
    on="on BNB Chain"
    crossed="drawn"
    paid={pay?.sent?.settled === true}
    facts={[
      { name: "The payee's wallet", value: <Address address={typed.payee} name="The payee's wallet" copy={copyText} /> },
      { name: 'Expires', value: moment(Date.parse(`${typed.expiry}Z`)) },
    ]}
  />
);

const Quote = ({ snapshot: { pay, typed, looked } }: { snapshot: RunSnapshot }) => (
  <Facts
    as="columns"
    facts={[
      { name: 'You send', value: pay?.zat ? <Amount size="lead" value={pay.zat} unit="ZEC" token="zec" /> : <Holding name="Being read" like="0.0692 ZEC" /> },
      { name: 'The payee receives exactly', value: <Amount size="lead" value={looked?.amount ? usdt(looked.amount) : typed.amount} unit="USDT" token="usdt" /> },
      { name: 'Refund address', value: pay?.refund ? <Address address={pay.refund} name="Refund address" copy={copyText} /> : <Holding name="Being read" like="t1Simu…2fSL" /> },
      { name: 'Its history', value: pay?.history ? <Mark state={pay.history.mark}>{pay.history.word}</Mark> : <Holding name="Being read" like="No history seen on Zcash" /> },
    ]}
  />
);

const PaymentView = ({ snapshot }: { snapshot: RunSnapshot }) => {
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
const ReceiptView = ({ snapshot: { receipt, looked, typed } }: { snapshot: RunSnapshot }) => {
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
        <div className="walk-checks">
          <Steps name="Six checks on public data" steps={receipt?.steps ?? CHECKS.map((text) => ({ mark: 'waiting', word: 'Waiting', text }))} />
        </div>
      </Row>
    </>
  );
};

/** All six checks have passed on the example: now one with real money, or a request of one's own. */
const On = () => (
  <div className="walk-on">
    <Button kind="outline" href={`${pathOf('r')}#${NEWEST_RECEIPT}`}>
      Check a real payment
    </Button>
    <Button kind="gold" href={WAYS_IN[0].href}>
      {WAYS_IN[0].text}
    </Button>
  </div>
);

/** One request from the first field to the receipt, in one sheet. */
export function Example({ snapshot, actions }: RunProps) {
  const { title, state, problems, action, passed } = runView(snapshot);
  const { view, crossed, looked } = snapshot;
  const sheet = useRef<HTMLDivElement>(null);
  const held = useRef(false);
  // Counts what is refused because a field is wrong: each brings the focus to that field, and with it what is wrong into view.
  const [refused, refuse] = useState(0);
  const asks = (act: () => void) => () => {
    act();
    if (crossed === 'no' && looked && !looked.address) refuse((n) => n + 1);
  };
  const press = asks(() => actions.press(action.press));
  useLayoutEffect(() => {
    if (refused) sheet.current?.querySelector<HTMLElement>('[aria-invalid]')?.focus();
  }, [refused]);
  // What was pressed by keyboard goes when something else comes in its place. The focus goes on to that.
  useLayoutEffect(() => {
    if (held.current && document.activeElement === document.body) sheet.current?.querySelector<HTMLElement>('.action a, .action button')?.focus({ preventScroll: true });
  }, [passed, crossed]);
  return (
    <section aria-labelledby="three" className="scene walk px-frame">
      <div className="walk-text">
        <h2 id="three" className="text-section">
          One request, three people
        </h2>
        <div className="walk-lead">
          {import.meta.env.SSR || import.meta.env.DEV ? (
            <Written id="walk">
              <p>Go through a whole payment here. The address of the request is computed by the code of the app, from what you type.</p>
            </Written>
          ) : (
            <Kept id="walk" />
          )}
        </div>
        <Tabs name="One request, three people" tabs={TABS} selected={view} onSelect={(id) => asks(() => actions.select(id as ViewId))()} panel={PANEL} />
        <div className="walk-refused">
          {import.meta.env.SSR || import.meta.env.DEV ? (
            <Written id="wrong">
              <h3 className="text-title">What is wrong is refused before anything is sent</h3>
              <p>Try one wrong character in the payee's wallet. Capital and small letters follow from the address itself, so one wrong character almost always breaks them.</p>
            </Written>
          ) : (
            <Kept id="wrong" />
          )}
        </div>
      </div>
      <div
        ref={sheet}
        translate="no"
        onFocus={() => {
          held.current = true;
          actions.touch();
        }}
        onBlur={() => void (held.current = false)}
        onPointerDown={actions.touch}
        className="walk-sheet"
      >
        <TabPanel id={PANEL} selected={view}>
          <Sheet level={3} title={title} state={<State state={state} />}>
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
            {/* The button changes in its place, and so do the two links. The second click of a double one was meant for the button before. */}
            <div onClickCapture={(e) => e.detail > 1 && (e.preventDefault(), e.stopPropagation())}>
              <Action
                note={
                  snapshot.failed ? (
                    'The example did not load. Check your internet connection, then try again.'
                  ) : (
                    <>
                      {/* On a phone the head of the sheet, which says it, is out of the window by now. */}
                      {passed && state && <Mark state={state.mark}>{state.word}</Mark>}
                      <span>Example. Nothing is sent.</span>
                      {crossed !== 'no' && (
                        <button type="button" className="link" onClick={() => actions.press('again')}>
                          Start again
                        </button>
                      )}
                    </>
                  )
                }
              >
                {passed ? (
                  <On />
                ) : (
                  <Button kind={action.kind} wide busy={action.busy !== null} busyWord={action.busy ?? undefined} onPress={press}>
                    {action.text}
                  </Button>
                )}
              </Action>
            </div>
          </Sheet>
        </TabPanel>
      </div>
    </section>
  );
}
