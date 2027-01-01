// Every part once on the dark ground and once on the clear one. All their states stand above on the ground of the page, and
// the button over the two gives the whole page the other ground.
import { useEffect, useState, type ReactNode } from 'react';
import { copyText } from '../../ground/copy.ts';
import { WatchDemo } from '../../film/index.ts';
import { Code } from '../code.tsx';
import {
  Action,
  Address,
  Amount,
  Band,
  Button,
  Checks,
  Copy,
  Facts,
  Field,
  Fields,
  Folded,
  Holding,
  Link,
  Machine,
  Mark,
  NothingPublic,
  Notice,
  Row,
  Sheet,
  Steps,
  Strokes,
  TabPanel,
  Tabs,
  Terms,
  Tick,
  Token,
} from '../index.ts';
import type { MarkState } from '../index.ts';
import { AMOUNT, EIGHT, EXPIRES, PAYEE, PAY_LINK, REFERENCE, REFUND, REQUEST } from './data.ts';

export type Ground = 'dark' | 'clear';

const MARKS: readonly (readonly [MarkState, string])[] = [
  ['waiting', 'Waiting'],
  ['now', 'Converting'],
  ['partway', 'Arrived'],
  ['done', 'Done'],
  ['refused', 'Refused'],
  ['unknown', 'Could not check'],
];
const VIEWS = [
  { id: 'asks', title: 'Payee', text: 'asks for an exact amount' },
  { id: 'pays', title: 'Payer', text: 'pays from shielded ZEC' },
];

const Group = ({ name, children }: { name: string; children: ReactNode }) => (
  <div className="grid min-w-0 content-start gap-4 border-t border-line py-6">
    <h3 className="text-small font-medium text-ink-2">{name}</h3>
    {children}
  </div>
);

/** A term of the landing page, without what it changes. */
const Term = ({ changed }: { changed?: boolean }) => (
  <div role="group" aria-label={changed ? 'A changed amount' : 'An amount'} data-changed={changed || undefined}>
    <p className="text-mark text-ink-2">Amount in USDT</p>
    <div className="cent-box">
      <button type="button" aria-label="Less" className="cent-press">
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M3 8h10" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>
      <output>{changed ? '48.51' : AMOUNT}</output>
      <button type="button" aria-label="More" className="cent-press">
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="M3 8h10M8 3v10" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>
    </div>
  </div>
);

const Nested = ({ ground }: { ground: Ground }) => (
  <div data-ground={ground} className="grid justify-items-start gap-4 rounded-sheet p-6">
    <p className="text-ink-2">{ground === 'dark' ? 'A dark part in a clear one' : 'A clear part in a dark one'}</p>
    <div className="flex flex-wrap items-center gap-4">
      <Button kind="gold">Gold</Button>
      <Button kind="outline">Outline</Button>
      <Mark state="done" gold>
        Settled
      </Mark>
      <Link href="#grounds">A link</Link>
    </div>
  </div>
);

function Every({ ground }: { ground: Ground }) {
  const [view, setView] = useState('asks');
  const [reference, setReference] = useState(REFERENCE);
  const [amount, setAmount] = useState('0');
  const [accepted, setAccepted] = useState(true);
  return (
    <div data-ground={ground} className="grid min-w-0 content-start rounded-sheet border border-line p-4 md:p-8">
      <p className="pb-6 text-title">{ground === 'dark' ? 'Dark: shielded' : 'Clear: public'}</p>
      <Group name="Head">
        <div className="flex flex-wrap items-center gap-4">
          <p className="logo">
            <Strokes />
            Payee Only
          </p>
          <WatchDemo />
        </div>
      </Group>
      <Group name="Button, Copy">
        <div className="flex flex-wrap gap-4">
          <Button kind="gold">Gold</Button>
          <Button>Ink</Button>
          <Button kind="outline">Outline</Button>
          <Button kind="text">In a text</Button>
        </div>
        <div className="flex flex-wrap gap-4">
          <Button kind="gold" busy busyWord="Asking">
            Busy
          </Button>
          <Button busy busyWord="Checking">
            Busy
          </Button>
          <Copy text={PAY_LINK} copy={copyText}>
            Copy it
          </Copy>
        </div>
        <div>
          <Button kind="gold" off="It says why it is off.">
            Off
          </Button>
        </div>
      </Group>
      <Group name="Link, Folded">
        <p>
          A link in a sentence: <Link href="#grounds">what the payer sees</Link>
        </p>
        <Folded open title="A folded part">
          <p className="text-ink-2">What most people do not need stands behind its title.</p>
        </Folded>
      </Group>
      <Group name="Mark, Token, tag">
        <ul className="flex flex-wrap gap-x-6 gap-y-3">
          {MARKS.map(([state, word]) => (
            <li key={state}>
              <Mark state={state}>{word}</Mark>
            </li>
          ))}
          <li>
            <Mark state="done" gold>
              Settled
            </Mark>
          </li>
        </ul>
        <p className="flex flex-wrap items-center gap-4">
          <Token name="zec" /> <Token name="usdt" /> <Token name="bnb" /> <span className="example-tag">Example</span>
        </p>
      </Group>
      <Group name="Field, Tick, term">
        <Fields>
          <Field kind="text" label="Reference" hint="The payer sees it" value={reference} onChange={setReference} />
          <Field kind="amount" label="Amount" unit="USDT" on="on BNB Chain" value={amount} onChange={setAmount} problem="Type an amount above zero." />
          <Field kind="address" label="The payee's wallet" value={PAYEE} onChange={() => {}} fixed />
        </Fields>
        <Tick checked={accepted} onChange={setAccepted}>
          I accept the terms of use.
        </Tick>
        <div className="grid gap-3 sm:grid-cols-2">
          <Term />
          <Term changed />
        </div>
      </Group>
      <Group name="Tabs">
        <Tabs name={`Whose view, ${ground}`} tabs={VIEWS} selected={view} onSelect={setView} panel={`view-${ground}`} />
        <TabPanel id={`view-${ground}`} selected={view}>
          <p>{VIEWS.find((v) => v.id === view)?.text}</p>
        </TabPanel>
      </Group>
      <Group name="Notice">
        <Notice mark="refused" word="Refused">
          Send nothing to this request.
        </Notice>
      </Group>
      <Group name="Sheet, Terms, Steps, Checks, Band">
        <Sheet
          level={3}
          title="Payment"
          state="Example"
          band={
            <Band
              title="Everyone can see"
              facts={[
                { name: 'Time, ZEC sent', when: 'once sent', value: '0.0692 ZEC', time: '3 Jan 2027, 10:33 UTC' },
                { name: 'Payee', when: 'once settled' },
              ]}
            />
          }
        >
          <Terms reference={REFERENCE} amount={AMOUNT} unit="USDT" on="on BNB Chain" crossed="drawn" facts={[{ name: 'Expires', value: EXPIRES }]} />
          <Row name="Address of this request">
            <Address address={REQUEST} whole />
          </Row>
          <Row>
            <Steps
              name={`Steps, ${ground}`}
              steps={[
                { mark: 'done', word: 'Done', text: 'Sent from the wallet', time: '10:31 UTC' },
                { mark: 'done', word: 'Done', text: 'Seen on Zcash', time: '10:33 UTC' },
                { mark: 'now', word: 'Converting', text: 'Taken by the route' },
                { mark: 'waiting', word: 'Waiting', text: 'Settled to the payee' },
              ]}
            />
          </Row>
          <Checks
            name={`Checks, ${ground}`}
            heads={{ expected: 'Expected', found: 'Found', source: 'Source' }}
            checks={[
              { mark: 'done', word: 'Pass', what: 'The terms, ids and address', expected: '48.50 USDT', found: '48.50 USDT', sources: [{ text: 'BNB Chain', href: '#grounds', took: '0.8 s' }] },
              { mark: 'refused', word: 'Failed', what: 'The record of the route', sources: [{ text: 'NEAR Intents' }] },
            ]}
          />
          <Action note="Tested, not audited.">
            <Button kind="gold" wide>
              Gold, wide
            </Button>
          </Action>
        </Sheet>
        <Sheet level={3} title="Request" state={<Mark state="waiting">Open</Mark>} band={<NothingPublic title="Everyone can see: nothing yet.">This request is written on no chain.</NothingPublic>}>
          <Row>
            <Holding like="A value that is being read" name="Being read" />
          </Row>
        </Sheet>
      </Group>
      <Group name="Amount, Address, Machine, Facts">
        <p>
          <Amount value={EIGHT} unit="ZEC" token="zec" size="lead" />
        </p>
        <Facts
          facts={[
            { name: 'Refund address', value: <Address address={REFUND} name="Refund address" copy={copyText} /> },
            { name: 'Reference', value: <Machine>{REFERENCE}</Machine> },
          ]}
        />
      </Group>
      <Group name="Code, block of code">
        <div>
          <Code text={PAY_LINK} name="Code of the pay link" />
        </div>
        <pre className="code">
          <code>
            <span>function isPaid(uint64 expiry, bytes32 refHash)</span>
            <span>return totalPaid &gt;= PRICE;</span>
          </code>
        </pre>
      </Group>
      <Group name="Ground">
        <Nested ground={ground === 'dark' ? 'clear' : 'dark'} />
      </Group>
    </div>
  );
}

export function Grounds() {
  const [whole, setWhole] = useState<Ground>('dark');
  useEffect(() => {
    document.documentElement.dataset['ground'] = whole;
  }, [whole]);
  return (
    <section aria-label="Both grounds" id="grounds" className="grid gap-6 border-t border-line py-8">
      <h2 className="text-title">Both grounds</h2>
      <div>
        <Button kind="outline" onPress={() => setWhole(whole === 'dark' ? 'clear' : 'dark')}>
          {whole === 'dark' ? 'The whole page in the clear' : 'The whole page in the dark'}
        </Button>
      </div>
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <Every ground="dark" />
        <Every ground="clear" />
      </div>
    </section>
  );
}
