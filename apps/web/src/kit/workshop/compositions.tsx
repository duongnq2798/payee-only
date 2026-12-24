// Three whole sheets made of the parts, with the numbers of the example.
import { useState } from 'react';
import { useAnnounce } from '../../ground/announce.tsx';
import { copyText } from '../../ground/copy.ts';
import { Action, Address, Amount, Band, Body, Button, Checks, Code, Copy, Face, Facts, Field, Fields, Machine, Mark, NothingPublic, Row, Sheet, Split, Steps, Terms, Tick } from '../index.ts';
import type { Crossed, MarkState, PublicFact, Step } from '../index.ts';
import { AMOUNT, EXPIRES, PAYEE, PAY_LINK, RECEIPT_LINK, REFERENCE, REFUND, REQUEST } from './data.ts';

/** The form and the crossed request are one sheet: press "Fix the terms", or start `from` the end. */
export function NewRequest({ from }: { from: Crossed }) {
  const [crossed, setCrossed] = useState(from);
  const [reference, setReference] = useState(REFERENCE);
  const [amount, setAmount] = useState(AMOUNT);
  const [payee, setPayee] = useState(PAYEE);
  const [expires, setExpires] = useState('2027-01-05T12:00');
  const [problem, setProblem] = useState<string | null>(null);
  const [plays, setPlays] = useState(0);
  const fixed = crossed !== 'no';
  const wrong = Number(amount) > 0 ? null : 'Type an amount above zero.';
  // The change is on the screen at once. Who listens hears it once.
  useAnnounce(crossed === 'drawing' ? 'Terms fixed' : null);
  return (
    <div className="grid gap-4">
      <Sheet
        title={fixed ? 'Request' : 'New request'}
        state={fixed ? <Mark state="done">Terms fixed</Mark> : 'Example'}
        band={<NothingPublic title="Everyone can see: nothing yet.">This request is written on no chain.</NothingPublic>}
      >
        <Face key={plays} crossed={crossed}>
          <Fields>
            <Field kind="text" label="Reference" hint="The payer sees it" value={reference} onChange={setReference} fixed={fixed} />
            <Field kind="amount" label="Amount" value={amount} onChange={setAmount} onLeave={() => setProblem(wrong)} problem={problem} unit="USDT" on="on BNB Chain" fixed={fixed} />
          </Fields>
        </Face>
        <Row>
          <Fields>
            <Field kind="address" label="The payee's wallet" hint="Money moves only here" value={payee} onChange={setPayee} fixed={fixed} />
            <Field kind="moment" label="Expires" hint="In UTC" value={expires} onChange={setExpires} fixed={fixed} />
          </Fields>
        </Row>
        <Row name="Address of this request">
          <Address address={REQUEST} whole />
        </Row>
        <Action note="Contracts not deployed yet, not audited.">
          {fixed ? (
            <Copy text={PAY_LINK} copy={copyText} kind="ink" wide>
              Copy the link
            </Copy>
          ) : (
            <Button wide onPress={() => (wrong ? setProblem(wrong) : setCrossed('drawing'))}>
              Fix the terms
            </Button>
          )}
        </Action>
        {fixed && (
          <Row>
            <div className="flex flex-wrap gap-6">
              <Code text={PAY_LINK} name="Code of the pay link. The link stands next to it." />
              <div className="min-w-0 flex-1 basis-1/3 text-small">
                <p className="text-ink-2">The pay link</p>
                <div className="line-clamp-4">
                  <Machine>{PAY_LINK}</Machine>
                </div>
              </div>
            </div>
          </Row>
        )}
      </Sheet>
      <p className="flex flex-wrap gap-x-6 gap-y-2">
        <Button
          kind="outline"
          onPress={() => {
            // Out of the form the fields have to stay the same elements. A sheet that is crossed already starts anew.
            if (fixed) setPlays(plays + 1);
            setCrossed('drawing');
          }}
        >
          Play the crossing
        </Button>
        <Button kind="text" onPress={() => setCrossed('no')}>
          Back to the form
        </Button>
      </p>
    </div>
  );
}

const terms = (
  <Terms
    reference={REFERENCE}
    amount={AMOUNT}
    unit="USDT"
    on="on BNB Chain"
    crossed="drawn"
    facts={[
      { name: "The payee's wallet", value: <Address address={PAYEE} name="The payee's wallet" copy={copyText} /> },
      { name: 'Expires', value: EXPIRES },
    ]}
  />
);

const stays = (
  <Row name="Stays shielded">
    <ul className="flex flex-wrap gap-x-6 font-medium">
      <li>Balance</li>
      <li>Shielded history</li>
      <li>Shielded address</li>
    </ul>
    <p className="text-small text-ink-2">This page never sends, stores or shows them.</p>
  </Row>
);

const EVERYONE = [
  { name: 'Time, ZEC sent', when: 'once sent', value: '0.0692 ZEC', time: '3 Jan 2027, 10:33 UTC' },
  { name: 'Refund address', when: 't1bpkH…mucu, once sent', value: <Address address={REFUND} name="Refund address" copy={copyText} /> },
  { name: 'USDT arrived', when: 'once it arrived', value: '48.50 USDT', time: '3 Jan 2027, 10:42 UTC' },
  { name: 'Payee', when: 'once settled', value: <Address address={PAYEE} name="Payee" copy={copyText} /> },
];
/** The first `n` of the four facts are public. From the press on, and until the payment is seen, nobody can say it of the first two. */
const everyone = (n: number, sent = false): PublicFact[] => EVERYONE.map(({ name, when, ...is }, i) => ({ name, when: sent && i < 2 ? 'Maybe public already' : when, ...(i < n && is) }));

/** The five events of a payment. */
const DONE = [
  { mark: 'done', word: 'Done', text: 'Sent from the wallet', time: '10:31 UTC' },
  { mark: 'done', word: 'Done', text: 'Seen on Zcash', time: '10:33 UTC' },
  { mark: 'done', word: 'Done', text: 'Taken by the route', time: '10:36 UTC' },
  { mark: 'done', word: 'Done', text: 'Arrived on BNB Chain', time: '10:42 UTC' },
  { mark: 'done', word: 'Done', text: 'Settled to the payee', time: '10:43 UTC' },
] as const satisfies readonly Step[];
/** One of them has happened, and the next is under way: the word at the head of the sheet, the steps, and how many facts are public. */
const moment = (happened: number, word: string, facts: number, next?: Pick<Step, 'mark' | 'word' | 'text'>): { mark: MarkState; word: string; steps: Step[]; facts: number } => ({
  mark: next?.mark ?? 'done',
  word,
  facts,
  steps: DONE.map((s, i) => (i < happened || !next ? s : i === happened ? next : { mark: 'waiting', word: 'Waiting', text: s.text })),
});
const MOMENTS = [
  moment(1, 'Sent', 0, { mark: 'now', word: 'Under way', text: 'Looking for it on Zcash' }),
  moment(2, 'Seen on Zcash', 2, { mark: 'now', word: 'Under way', text: 'Waiting for the route' }),
  moment(3, 'Converting', 2, { mark: 'now', word: 'Under way', text: 'The route converts it to USDT' }),
  moment(4, 'Arrived', 3, { mark: 'partway', word: 'Waiting', text: 'Waits to be settled' }),
  moment(5, 'Settled', 4),
];

/** `from` null: the amount is shown and nobody has paid. Otherwise one of the five moments. */
export function Payment({ from }: { from: number | null }) {
  const [at, setAt] = useState(from);
  const [accepted, setAccepted] = useState(true);
  const now = at === null ? undefined : MOMENTS[at];
  useAnnounce(at === from ? null : (now?.word ?? null));
  const quote = (
    <div className="grid gap-4">
      <Facts
        as="columns"
        facts={[
          { name: 'You send', value: <Amount size="lead" value="0.0692" unit="ZEC" token="zec" /> },
          { name: 'The payee receives exactly', value: <Amount size="lead" value="48.50" unit="USDT" token="usdt" /> },
          { name: 'Refund address', value: <Address address={REFUND} name="Refund address" copy={copyText} /> },
          { name: 'Its history', value: <Mark state="done">No public history seen</Mark> },
        ]}
      />
      <Tick checked={accepted} onChange={setAccepted}>
        I accept the terms of use.
      </Tick>
    </div>
  );
  return (
    <div className="grid gap-4">
      <Sheet
        title="Request"
        state={now ? <Mark state={now.mark}>{now.word}</Mark> : 'Example'}
        band={<Band title={now ? 'Everyone can see' : 'Everyone will see'} facts={everyone(now?.facts ?? 0, now !== undefined)} />}
      >
        {terms}
        <Body view={now ? 'steps' : 'quote'} room={quote}>
          {now ? <Steps name="The five steps of the payment" steps={now.steps} /> : quote}
        </Body>
        {stays}
        <Action note={now ? 'Anyone can check it, without a wallet.' : 'Contracts not deployed yet, not audited.'}>
          {now ? (
            <Copy text={RECEIPT_LINK} copy={copyText} kind="ink" wide>
              Copy the receipt link
            </Copy>
          ) : (
            <Button kind="public" wide onPress={() => setAt(0)} off={accepted ? null : 'Accept the terms of use first. The exact amount in ZEC is asked for after that.'}>
              Pay from shielded ZEC
            </Button>
          )}
        </Action>
      </Sheet>
      <p className="flex flex-wrap gap-x-6 gap-y-2">
        <Button kind="outline" onPress={() => setAt((n) => (n === null ? 0 : n === MOMENTS.length - 1 ? null : n + 1))}>
          One step further
        </Button>
        <Button kind="text" onPress={() => setAt(null)}>
          From the start
        </Button>
      </p>
    </div>
  );
}

const HEADS = { word: 'Result', what: 'Check', seen: 'Expected and found', expected: 'Expected', found: 'Found', source: 'Source' };

export const Receipt = () => (
  <Sheet title="Receipt" state={<Mark state="done">6 of 6 pass</Mark>} band={<Band title="Everyone can see" facts={everyone(4)} />}>
    <Split
      side={
        <>
          <Row>
            <p className="text-section">Paid on time from shielded funds</p>
          </Row>
          {terms}
          <Row>
            <Facts
              facts={[
                { name: 'Arrived', value: '3 Jan 2027, 10:42 UTC' },
                { name: 'Settled', value: '3 Jan 2027, 10:43 UTC' },
              ]}
            />
          </Row>
          <Row>
            <div className="flex flex-wrap gap-3">
              <Copy text={RECEIPT_LINK} copy={copyText}>
                Copy the link
              </Copy>
              <Button kind="outline">Check again</Button>
            </div>
          </Row>
        </>
      }
    >
      <Checks
        name="Six checks on public data"
        heads={HEADS}
        checks={[
          {
            mark: 'done',
            word: 'Pass',
            what: 'The terms, ids and address are recomputed on this device',
            expected: 'the address that this receipt names',
            // The part and not a short text: on paper it is whole.
            found: <Address address={REQUEST} name="The address of this request" copy={copyText} />,
            sources: [{ text: 'This device' }],
          },
          { mark: 'done', word: 'Pass', what: "The route's record names this deposit, this address and this amount", expected: '48.50 USDT, status SUCCESS', found: 'status SUCCESS, all three match', sources: [{ text: 'NEAR Intents', href: '#main' }] },
          { mark: 'done', word: 'Pass', what: 'First Zcash source: mined, no transparent input, pays the deposit address', expected: 'at least 0.0692 ZEC', found: '0.0692 ZEC, no transparent input', sources: [{ text: 'ZecBlock', href: '#main' }] },
          { mark: 'done', word: 'Pass', what: 'A second, independent Zcash source reports the same', expected: 'the same as the first source', found: 'the same as the first source', sources: [{ text: 'Blockchair', href: '#main' }] },
          { mark: 'done', word: 'Pass', what: 'The USDT reached the address of the request, in full and before the expiry', expected: '48.50 USDT by 5 Jan 2027, 12:00 UTC', found: '48.50 USDT on 3 Jan 2027, 10:42 UTC', sources: [{ text: 'BNB Chain', href: '#main' }] },
          { mark: 'done', word: 'Pass', what: "The money was moved to the payee, and the contract's record says so", expected: '48.50 USDT to the payee', found: '48.50 USDT, settled 3 Jan 2027, 10:43 UTC', sources: [{ text: 'BNB Chain', href: '#main' }] },
        ]}
      />
    </Split>
  </Sheet>
);
