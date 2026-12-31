// Every part in every state, also with content that is long or hostile.
import { useState, type ReactNode } from 'react';
import { copyText } from '../../ground/copy.ts';
import {
  Action,
  Address,
  Amount,
  Band,
  Body,
  Button,
  Checks,
  Copy,
  Face,
  Facts,
  Field,
  Fields,
  Folded,
  Holding,
  InPlace,
  Link,
  Machine,
  Mark,
  NothingPublic,
  Notice,
  Plain,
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
import { Code } from '../code.tsx';
import type { Check, MarkState, Step } from '../index.ts';
import { AMOUNT, DEPOSIT, EIGHT, EMOJI, EXPIRES, LONG_LINK, MIXED, PAYEE, PAY_LINK, RECEIPT_LINK, REFERENCE, REFUND, REQUEST, RIGHT_TO_LEFT, STACKED, TXID, VIETNAMESE, WALL } from './data.ts';

/** A part, or a family of them, under its names and its import line. */
export const Shown = ({ name, from = '../kit/index.ts', children }: { name: string; from?: string; children: ReactNode }) => (
  <section aria-label={name} data-part={name} className="grid gap-6 border-t border-line py-8">
    <div className="flex flex-wrap items-baseline justify-between gap-x-6">
      <h2 className="text-title">{name}</h2>
      <code className="font-mono text-small text-ink-2">{`import { ${name} } from '${from}';`}</code>
    </div>
    {children}
  </section>
);

const Pair = ({ children }: { children: ReactNode }) => <div className="grid items-start gap-6 lg:grid-cols-2">{children}</div>;
/** A sheet without its head and without a band. */
const Paper = ({ children }: { children: ReactNode }) => (
  <div className="sheet">
    <div className="grid gap-4 px-(--inset) py-6">{children}</div>
  </div>
);
const Under = ({ says, children }: { says: string; children: ReactNode }) => (
  <div className="grid min-w-0 content-start gap-2">
    <p className="text-small text-ink-2">{says}</p>
    {children}
  </div>
);

const WORDS: Record<MarkState, string> = { waiting: 'Waiting', now: 'Converting', partway: 'Arrived', done: 'Done', refused: 'Refused', unknown: 'Could not check' };
const Marks = () => (
  <ul className="flex flex-wrap gap-x-8 gap-y-3">
    {(Object.keys(WORDS) as MarkState[]).map((s) => (
      <li key={s}>
        <Mark state={s}>{WORDS[s]}</Mark>
      </li>
    ))}
  </ul>
);

function Buttons() {
  const [busy, setBusy] = useState(true);
  return (
    <>
      <div className="flex flex-wrap items-center gap-4">
        <Button>Create the request</Button>
        <Button kind="outline">Check again</Button>
        <Button kind="gold">Settle to the payee</Button>
        <Button kind="text">Not now</Button>
        <Button href="#main" kind="outline">
          A link that looks the same
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <Button busy={busy} busyWord="Asking the wallet">
          Connect Noir Wallet
        </Button>
        <Button kind="outline" busy={busy} busyWord="Checking">
          Check again
        </Button>
        <Button kind="gold" busy={busy} busyWord="Asking the wallet">
          Pay from shielded ZEC
        </Button>
      </div>
      <div>
        <Button kind="text" onPress={() => setBusy(!busy)}>
          {busy ? 'End the wait' : 'Wait again'}
        </Button>
      </div>
      <Pair>
        <Sheet level={3} title="On a sheet">
          <Action>
            <Button wide busy={busy} busyWord="Answer in the wallet window">
              Connect Noir Wallet
            </Button>
          </Action>
          <Action>
            <Button kind="gold" wide busy={busy} busyWord="Getting ready">
              Pay from shielded ZEC
            </Button>
          </Action>
          <Action>
            <Button kind="gold" wide off="Accept the terms of use first. The exact amount in ZEC is asked for after that.">
              Pay from shielded ZEC
            </Button>
          </Action>
        </Sheet>
        <div>
          <Button off="Noir Wallet was not found in this browser. Install it, then try again.">Connect Noir Wallet</Button>
        </div>
      </Pair>
    </>
  );
}

/** A field that keeps what is typed. */
function Typed({ from, ...rest }: { from: string } & Omit<Parameters<typeof Field>[0], 'value' | 'onChange'>) {
  const [value, setValue] = useState(from);
  return <Field {...rest} value={value} onChange={setValue} />;
}

const Fielded = () => (
  <Pair>
    <Under says="Empty, and filled">
      <Paper>
        <Fields>
          <Typed from="" kind="text" label="Reference" hint="The payer sees it" />
          <Typed from="" kind="amount" label="Amount" unit="USDT" on="on BNB Chain" placeholder="0.00" />
          <Typed from="" kind="address" label="The payee's wallet" />
          <Typed from="2027-01-05T12:00" kind="moment" label="Expires" hint="In UTC" />
        </Fields>
      </Paper>
    </Under>
    <Under says="With a problem">
      <Paper>
        <Fields>
          <Typed from={WALL} kind="text" label="Reference" problem="The reference is too long. Use at most 140 bytes." />
          <Typed from="0" kind="amount" label="Amount" unit="USDT" on="on BNB Chain" problem="Type an amount above zero." />
          <Typed from="0xb0Ea289C81Dd4037Fb63Fd89324d1149129782" kind="address" label="The payee's wallet" problem="This address is two characters short." />
          <Typed from="2026-01-05T12:00" kind="moment" label="Expires" problem="This time has passed. Choose a later one." />
        </Fields>
      </Paper>
    </Under>
    <Under says="Long and hostile">
      <Paper>
        <Fields>
          <Typed from={WALL} kind="text" label="Reference" />
          <Typed from="1234567.123456789012345678" kind="amount" label="Amount" unit="USDT" on="on BNB Chain" />
          <Typed from={MIXED} kind="text" label="Reference" />
          <Typed from={DEPOSIT} kind="address" label="Refund address" />
        </Fields>
      </Paper>
    </Under>
    <Under says="The same, with fixed terms">
      <Paper>
        <Fields>
          <Typed fixed from={WALL} kind="text" label="Reference" />
          <Typed fixed from="1234567.123456789012345678" kind="amount" label="Amount" unit="USDT" on="on BNB Chain" />
          <Typed fixed from={MIXED} kind="text" label="Reference" />
          <Typed fixed from={DEPOSIT} kind="address" label="Refund address" />
        </Fields>
      </Paper>
    </Under>
    <Under says="Without a sheet its box starts where the text starts">
      <Typed from="98.50" kind="amount" label="Amount" unit="USDT" on="on BNB Chain" />
    </Under>
  </Pair>
);

function Ticks() {
  const [first, setFirst] = useState(false);
  const [second, setSecond] = useState(true);
  const [third, setThird] = useState(false);
  return (
    <Paper>
      <Tick checked={first} onChange={setFirst}>
        I accept the terms of use.
      </Tick>
      <Tick checked={third} onChange={setThird}>
        Link this payment to the public history of my refund address.
      </Tick>
      <Tick checked={second} onChange={setSecond}>
        I looked at the activity of my wallet, on this computer and on every other device with the same wallet, and there is no payment of 0.0692 ZEC from today in it.
      </Tick>
    </Paper>
  );
}

const PEOPLE = [
  { id: 'payee', title: 'The payee asks', text: 'an exact amount, an address that can pay only the payee' },
  { id: 'payer', title: 'The payer pays', text: 'from shielded ZEC, with one approval' },
  { id: 'anyone', title: 'Anyone checks', text: 'six checks on public data, without a wallet' },
];

function Tabbed() {
  const [selected, setSelected] = useState('payee');
  return (
    <div className="grid gap-6 lg:grid-cols-2">
      <Tabs name="Whose view" tabs={PEOPLE} selected={selected} onSelect={setSelected} panel="view" />
      <TabPanel id="view" selected={selected}>
        <Paper>
          <p>{PEOPLE.find((p) => p.id === selected)?.title}</p>
        </Paper>
      </TabPanel>
    </div>
  );
}

const Notices = () => (
  <Pair>
    <Paper>
      <Notice mark="refused" word="Refused">
        The address of the payee is on a sanctions list, so this app does not pay it. Send nothing to this request.
      </Notice>
      <Notice mark="unknown" word="Could not check" action={<Button kind="outline">Try again</Button>}>
        BNB Chain could not be read, so it is not known whether this request is already paid. Try again.
      </Notice>
    </Paper>
    <Paper>
      <Notice mark="unknown" word="Not known yet">
        <p>The payment may have been sent.</p>
        <p>The wallet named the transaction id {TXID}: compare it with its Activity.</p>
      </Notice>
      <Notice mark="now" word="At the wallet">
        Answer in the wallet window.
      </Notice>
      <Notice mark="waiting" word="Waiting for the bridge" action={<Button kind="text">Status of the route</Button>}>
        The bridge that credits ZEC has recorded nothing for at least 1 hour and 5 minutes. It is not known when, or whether, a payment made now would arrive. Wait until the bridge moves again, or confirm that you want to pay all the same.
      </Notice>
      <Notice mark="done" word="Paid">
        The full amount of this request has already arrived. There is nothing left to pay.
      </Notice>
    </Paper>
  </Pair>
);

const Machines = () => (
  <Pair>
    <Paper>
      {[REFERENCE, VIETNAMESE, EMOJI, MIXED, 'https://example.com is not a link here'].map((t) => (
        <Machine key={t}>{t}</Machine>
      ))}
    </Paper>
    <Paper>
      {[WALL, RIGHT_TO_LEFT, STACKED, '<b>no markup</b>'].map((t) => (
        <Machine key={t}>{t}</Machine>
      ))}
    </Paper>
  </Pair>
);

const refuses = async (): Promise<boolean> => false;

const Codes = () => (
  <Pair>
    <Under says="364 characters, 3 pixels a module">
      <Paper>
        <Code text={PAY_LINK} name="Code of the pay link" />
      </Paper>
    </Under>
    <Under says="900 characters, 2.5 pixels a module">
      <Paper>
        <Code text={LONG_LINK} name="Code of the longest pay link" />
      </Paper>
    </Under>
  </Pair>
);

const Being = ({ like, machine }: { like: ReactNode; machine?: boolean }) => <Holding like={like} name="Being read" {...(machine && { machine })} />;
function Held() {
  const [read, setRead] = useState(false);
  const whole = <Address address={REQUEST} whole />;
  return (
    <>
      <Pair>
        <Sheet level={3} title="Places only" band={<Band title="Everyone will see" facts={[{ name: 'USDT arrived', when: 'once it arrived' }, { name: 'Payee', when: 'once settled' }]} />}>
          <Terms
            reference={read ? REFERENCE : <Being machine like={REFERENCE} />}
            amount={read ? '499.999999' : <Being like="499.999999" />}
            unit="USDT"
            on="on BNB Chain"
            crossed="drawn"
            facts={[
              { name: "The payee's wallet", value: read ? <Address address={PAYEE} name="The payee's wallet" copy={copyText} /> : <Being machine like="0xb0Ea…829d" /> },
              { name: 'Expires', value: read ? EXPIRES : <Being like={EXPIRES} /> },
            ]}
          />
          <Row name="Address of this request">{read ? whole : <Being like={whole} />}</Row>
          <Action note="Tested, not audited.">{read ? <Button wide>Connect Noir Wallet</Button> : 'Reading the link'}</Action>
        </Sheet>
        <Paper>
          <p className="text-section">{read ? 'Paid on time from shielded funds' : <Being like="Paid on time from shielded funds" />}</p>
          <Facts
            as="columns"
            facts={[
              { name: 'You send', value: <Amount size="lead" value={read ? EIGHT : <Being like={EIGHT} />} unit="ZEC" token="zec" /> },
              { name: 'State', value: read ? 'Open' : <Being like="Open" /> },
              { name: 'Refund address', value: read ? <Address address={REFUND} name="Refund address" copy={copyText} /> : <Being machine like="t1bpkH…mucu" /> },
            ]}
          />
        </Paper>
      </Pair>
      <div>
        <Button kind="outline" onPress={() => setRead(!read)}>
          {read ? 'Read it again' : 'The values arrive'}
        </Button>
      </div>
    </>
  );
}

const facts = [
  { name: 'You need', value: 'Noir Wallet in Chrome on a computer' },
  { name: 'You do not need', value: 'BNB, a BNB Chain wallet, an account' },
  { name: 'Refund address', value: <Address address={REFUND} name="Refund address" copy={copyText} /> },
  { name: 'Its public history', value: '3 transactions' },
];

const VIEWS = ['quote', 'wallet', 'steps'] as const;
function Bodies() {
  const [at, setAt] = useState(0);
  const [accepted, setAccepted] = useState(false);
  const view = VIEWS[at % VIEWS.length] ?? 'quote';
  const quote = (
    <div className="grid gap-4">
      <Facts as="columns" facts={facts} />
      <Tick checked={accepted} onChange={setAccepted}>
        I accept the terms of use, and I link this payment to the public history of my refund address.
      </Tick>
    </div>
  );
  return (
    <Sheet level={3} title="A body that changes" state="Example">
      <Body view={view} room={quote} takesFocus={view === 'wallet'}>
        {view === 'quote' && quote}
        {view === 'wallet' && (
          <div className="grid justify-items-start gap-4">
            <p>Compare the amount with the window of Noir Wallet, then approve there. This text took the focus when it came.</p>
            <Button kind="text" onPress={() => setAt(0)}>
              Not now
            </Button>
          </div>
        )}
        {view === 'steps' && <Steps name="Steps" steps={FAILED} />}
      </Body>
      <Action>
        <Button wide onPress={() => setAt(at + 1)}>
          Change the view
        </Button>
      </Action>
    </Sheet>
  );
}

const FAILED: Step[] = [
  { mark: 'done', word: 'Done', text: 'Sent from the wallet', time: '10:31 UTC' },
  { mark: 'done', word: 'Done', text: 'Seen on Zcash', time: '10:33 UTC' },
  { mark: 'done', word: 'Done', text: 'Taken by the route', time: '10:36 UTC' },
  { mark: 'refused', word: 'Failed', text: 'The route could not convert it', time: '4 Jan 2027, 00:12 UTC', note: 'The ZEC goes back to the refund address, less a fee.' },
];
const UNKNOWN: Step[] = [
  { mark: 'done', word: 'Done', text: 'Sent from the wallet' },
  { mark: 'unknown', word: 'Could not check', text: 'Seen on Zcash', note: 'No source answered. The next look is in 20 seconds.' },
  { mark: 'waiting', word: 'Waiting', text: 'Taken by the route' },
];

function Bands() {
  const [n, setN] = useState(1);
  const all = [
    { name: 'Time, ZEC sent', when: 'once sent', value: `${EIGHT} ZEC`, time: '10 May 2027, 20:44 UTC' },
    { name: 'Refund address', when: 't1bpkH…mucu, once sent', value: <Address address={REFUND} name="Refund address" copy={copyText} /> },
    { name: 'USDT arrived', when: 'once it arrived', value: '1234567.12 USDT', time: '10 May 2027, 20:53 UTC' },
    { name: 'Payee', when: 'once settled', value: <Address address={PAYEE} name="Payee" copy={copyText} /> },
  ];
  return (
    <Pair>
      <Sheet level={3} title="A payment" band={<Band title="Everyone can see" facts={all.map(({ name, when, ...is }, i) => ({ name, when, ...(i < n && is) }))} />}>
        <Action>
          <Button wide onPress={() => setN((n + 1) % 5)}>
            Going public
          </Button>
        </Action>
      </Sheet>
      <Sheet level={3} title="A request" band={<NothingPublic title="Everyone can see: nothing yet.">This request is written on no chain.</NothingPublic>}>
        <Row>Nobody has paid it.</Row>
      </Sheet>
      <Sheet
        level={3}
        title="A payment that could not be read"
        band={
          <Band
            title="Everyone can see"
            facts={[
              { name: 'Time, ZEC sent', when: 'once sent', value: 'Public, not read on this page' },
              { name: 'Refund address', when: 'Maybe public already' },
              { name: 'USDT arrived', when: 'once it arrived' },
              { name: 'Payee', when: 'once settled' },
            ]}
          />
        }
      >
        <Row>What is public follows from what happened, not from what this page could read.</Row>
      </Sheet>
    </Pair>
  );
}

const HEADS = { expected: 'Expected', found: 'Found', source: 'Source' };
const HASH = `0x${'b2'.repeat(32)}`;
/** The first `n` have their answers. What is expected is known from the terms, so it stands there from the start. */
const running = (n: number): Check[] =>
  [
    { what: 'The terms, ids and address are recomputed on this device', expected: '0xCecA…005d', found: '0xCecA…005d', source: 'This device', took: '0.1 s' },
    { what: "The route's record names this deposit, this address and this amount", expected: '48.50 USDT, status SUCCESS', found: 'status SUCCESS, all three match', source: 'NEAR Intents', took: '1.4 s' },
    { what: 'First Zcash source: mined, no transparent input, pays the deposit address', expected: 'at least 0.0692 ZEC', found: '0.0692 ZEC, no transparent input', source: 'ZecBlock', took: '0.9 s' },
  ].map(({ what, expected, found, source, took }, i) =>
    i < n
      ? { mark: 'done', word: 'Pass', what, expected, found, sources: [{ text: source, took }] }
      : i === n
        ? { mark: 'now', word: 'Checking', what, expected, sources: [{ text: source }] }
        : { mark: 'waiting', word: 'Waiting', what, sources: [{ text: source }] },
  );
function Running() {
  const [n, setN] = useState(1);
  return (
    <Sheet level={3} title="While they run" state={<Mark state={n < 3 ? 'now' : 'done'}>{n} of 3</Mark>}>
      <Checks name="Checks that run" heads={HEADS} checks={running(n)} />
      <Row>
        <Button kind="outline" onPress={() => setN((n + 1) % 4)}>
          {n < 3 ? 'The next answer' : 'From the start'}
        </Button>
      </Row>
    </Sheet>
  );
}
const WRONG: Check[] = [
  { mark: 'refused', word: 'Failed', what: 'The USDT reached the address of the request, in full and before the expiry', expected: `48.50 USDT to ${REQUEST}`, found: `4.85 USDT in ${HASH}`, sources: [{ text: 'BNB Chain', href: '#main', took: '0.8 s' }] },
  {
    mark: 'unknown',
    word: 'Could not check',
    what: 'A second, independent Zcash source reports the same',
    expected: 'the same as the first source',
    found: 'no answer',
    sources: [
      { text: 'Blockchair', took: '10.0 s' },
      { text: 'ZecBlock', href: '#main', took: '0.6 s' },
    ],
  },
];

/** A sentence of the session can name a transaction, and it can stand in any of these places. */
function Named() {
  const says = `Nobody knows the transaction ${HASH} yet.`;
  return (
    <Sheet level={3} title="An id in every sentence" band={<NothingPublic title="Everyone can see:">{says}</NothingPublic>}>
      <Row name="In a row">{says}</Row>
      <Row>
        <Facts facts={[{ name: 'Transaction', value: HASH }]} />
        <Tick checked={false} onChange={() => {}}>
          {says}
        </Tick>
        <Typed from="" kind="text" label="Transaction id" problem={says} />
      </Row>
      <Row>
        <Steps name="A step with an id" steps={[{ mark: 'refused', word: 'Failed', text: says, note: says }]} />
      </Row>
      <Checks name="A check with an id" heads={HEADS} checks={[{ mark: 'unknown', word: 'Could not check', what: says, expected: says, found: says, sources: [{ text: HASH, href: '#main' }] }]} />
      <Action note={says}>{says}</Action>
      <Action>
        <Button wide off={says}>
          Follow this transaction
        </Button>
      </Action>
    </Sheet>
  );
}

function Faces() {
  const [plays, setPlays] = useState(0);
  return (
    <Pair>
      <Sheet level={3} title="Crossed">
        <Face key={plays} crossed={plays === 0 ? 'drawn' : 'drawing'}>
          <p className="text-lead">A text keeps clear of the strokes, crossed or not, however long it is.</p>
        </Face>
        <Action>
          <Button wide onPress={() => setPlays(plays + 1)}>
            Cross it again
          </Button>
        </Action>
      </Sheet>
      <Sheet level={3} title="A hostile link">
        <Terms reference={WALL} amount="1234567.123456789012345678" unit="USDT" on="on BNB Chain" crossed="drawn" facts={[{ name: "The payee's wallet", value: <Address address={PAYEE} name="The payee's wallet" copy={copyText} /> }, { name: 'Expires', value: EXPIRES }]} />
        <Terms reference={RIGHT_TO_LEFT} amount="999999.00" unit="USDT" on="on BNB Chain" crossed="drawn" facts={[{ name: 'Expires', value: EXPIRES }]} />
      </Sheet>
      <Under says="On the page itself, without a sheet">
        <Plain>
          <Terms reference={REFERENCE} amount={AMOUNT} unit="USDT" on="on BNB Chain" crossed="drawn" facts={[{ name: "The payee's wallet", value: <Address address={PAYEE} name="The payee's wallet" copy={copyText} /> }, { name: 'Expires', value: EXPIRES }]} />
          <Row name="Address of this request">
            <Address address={REQUEST} whole />
          </Row>
        </Plain>
      </Under>
    </Pair>
  );
}

export const Parts = () => (
  <>
    <Shown name="Mark">
      <Marks />
      <p>
        <Mark state="done" gold>
          Settled: gold, because it says something of this payment
        </Mark>
      </p>
      <Pair>
        <div className="rounded-plane bg-gold p-6 text-on-gold">
          <Marks />
        </div>
        <div className="rounded-plane bg-ink p-6 text-ground">
          <Marks />
        </div>
      </Pair>
    </Shown>
    <Shown name="Button">
      <Buttons />
    </Shown>
    <Shown name="Copy">
      <Pair>
        <div>
          <Copy text={PAY_LINK} copy={copyText}>
            Copy the link
          </Copy>
        </div>
        <Sheet level={3} title="On a sheet">
          <Action>
            <Copy text={RECEIPT_LINK} copy={copyText} kind="ink" wide>
              Copy the receipt link
            </Copy>
          </Action>
          <Row>
            <div className="flex flex-wrap gap-3">
              <Copy text={PAY_LINK} copy={refuses}>
                Copy where the browser refuses
              </Copy>
              <Button kind="outline">Check again</Button>
            </div>
          </Row>
        </Sheet>
      </Pair>
    </Shown>
    <Shown name="Field, Fields">
      <Fielded />
    </Shown>
    <Shown name="Tick">
      <Ticks />
    </Shown>
    <Shown name="Link">
      <Paper>
        <p>
          The place to press is higher than its line: <Link href="#link">what the payer sees</Link>
        </p>
      </Paper>
    </Shown>
    <Shown name="InPlace">
      <Paper>
        <div className="flex">
          <InPlace room={<p>As wide and as high as this sentence</p>}>
            <p>One word</p>
          </InPlace>
          <p className="pl-4">Stays here</p>
        </div>
      </Paper>
    </Shown>
    <Shown name="Folded">
      <Paper>
        <Folded title="The wallet did not send it">
          <p>What most people do not need stands behind its title.</p>
        </Folded>
      </Paper>
    </Shown>
    <Shown name="Tabs, TabPanel">
      <Tabbed />
    </Shown>
    <Shown name="Notice">
      <Notices />
    </Shown>
    <Shown name="Amount">
      <Paper>
        <Amount size="large" value={AMOUNT} unit="USDT" on="on BNB Chain" />
        <Amount size="large" value="499.999999" unit="USDT" on="on BNB Chain" />
        <Amount size="large" value="1234567.123456789012345678" unit="USDT" on="on BNB Chain" />
        <Amount size="lead" value={EIGHT} unit="ZEC" token="zec" />
        <Amount value="48.50" unit="USDT" />
      </Paper>
    </Shown>
    <Shown name="Token">
      <Paper>
        <ul className="flex flex-wrap gap-8 text-lead">
          <li className="flex items-center gap-2">
            <Token name="zec" /> ZEC
          </li>
          <li className="flex items-center gap-2">
            <Token name="usdt" /> USDT
          </li>
          <li className="flex items-center gap-2">
            <Token name="bnb" /> BNB Chain
          </li>
        </ul>
      </Paper>
    </Shown>
    <Shown name="Address">
      <Pair>
        <Under says="Short: press it">
          <Paper>
            <p>
              Refund address <Address address={REFUND} name="Refund address" copy={copyText} />
            </p>
          </Paper>
        </Under>
        <Under says="Whole, to compare by eye">
          <Paper>
            <Address address={REQUEST} whole />
            <Address address={DEPOSIT} whole />
          </Paper>
        </Under>
      </Pair>
    </Shown>
    <Shown name="Machine">
      <Machines />
    </Shown>
    <Shown name="Code" from="../kit/code.tsx">
      <Codes />
    </Shown>
    <Shown name="Holding">
      <Held />
    </Shown>
    <Shown name="Facts">
      <Pair>
        <Facts facts={facts} />
        <Paper>
          <Facts as="columns" facts={facts} />
          <Facts as="line" facts={facts} />
        </Paper>
      </Pair>
    </Shown>
    <Shown name="Steps">
      <Pair>
        <Under says="One that failed">
          <Paper>
            <Steps name="A payment that failed" steps={FAILED} />
          </Paper>
        </Under>
        <Under says="One that could not be checked">
          <Paper>
            <Steps name="A payment that could not be checked" steps={UNKNOWN} />
          </Paper>
        </Under>
      </Pair>
    </Shown>
    <Shown name="Checks">
      <Running />
      <Sheet level={3} title="One failed, one without an answer" state={<Mark state="refused">Not valid</Mark>}>
        <Checks name="Checks that did not pass" heads={HEADS} checks={WRONG} />
      </Sheet>
    </Shown>
    <Shown name="Band, NothingPublic">
      <Bands />
    </Shown>
    <Shown name="Face, Terms, Plain">
      <Faces />
    </Shown>
    <Shown name="Sheet, Row, Body, Action">
      <Pair>
        <Bodies />
        <Sheet level={3} title="Rows" state={<Mark state="waiting">Open</Mark>}>
          <Row>A row</Row>
          <Row name="With a name">Its name stands at the left where there is room, and over it where there is not.</Row>
          <Action note="One line that may be empty.">
            <Button wide>The main action</Button>
          </Action>
        </Sheet>
      </Pair>
      <Named />
    </Shown>
    <Shown name="Strokes">
      <p className="flex items-center gap-2 text-title">
        <Strokes /> Payee Only
      </p>
    </Shown>
  </>
);
