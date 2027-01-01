import { useEffect, useRef, useState, type ReactNode } from 'react';
import { copyText } from '../ground/copy.ts';
import { Action, Address, Band, Button, Copy, Facts, Holding, Mark, Notice, Row, Sheet, Terms } from '../kit/index.ts';
import { FindReceipt } from '../shared/FindReceipt.tsx';
import { Settle, settlesHere, type Settling } from '../shared/index.ts';
import type { Finding } from '../shared/useFinding.ts';
import { CheckAgain } from './CheckAgain.tsx';
import { LinkText } from './LinkText.tsx';
import { isPaid } from '../shared/request.ts';
import { sheetOf, type Entry, type SheetView } from './requests.ts';

const READ = 'Being read';

/** Asks once more. The press that is meant stands where the first one stood only after the question has been read. */
function Remove({ how, link, remove }: { how: 'quietly' | 'warn'; link: string; remove: () => boolean }) {
  const [at, setAt] = useState<'idle' | 'asked' | 'refused'>('idle');
  const question = useRef<HTMLParagraphElement>(null);
  const first = useRef<HTMLDivElement>(null);
  const [back, setBack] = useState(false);
  useEffect(() => {
    if (at === 'asked') question.current?.focus();
    if (back && at === 'idle') first.current?.querySelector('button')?.focus();
  }, [at, back]);
  if (at === 'idle') {
    return (
      <div ref={first}>
        <Button kind="text" onPress={() => setAt('asked')}>
          Remove from this list
        </Button>
      </div>
    );
  }
  return (
    <div className="grid gap-3">
      <p ref={question} tabIndex={-1} className="max-w-text">
        <span className="font-medium">Remove this request from the list of this browser?</span>
        {how === 'warn' && ' Whoever has the link can still pay this request. Keep the link: with it you can add the request again.'}
      </p>
      <div className="flex flex-wrap gap-3">
        <Button kind="outline" onPress={() => !remove() && setAt('refused')}>
          Remove it
        </Button>
        {how === 'warn' && (
          <Copy text={link} copy={copyText}>
            Copy the link
          </Copy>
        )}
        <Button
          kind="outline"
          onPress={() => {
            setBack(true);
            setAt('idle');
          }}
        >
          Keep it
        </Button>
      </div>
      {at === 'refused' && <p role="alert">The request was not removed, because the list in this browser could not be changed.</p>}
    </div>
  );
}

const WhatEveryoneSees = ({ sheet, payee }: { sheet: SheetView; payee: string }) => (
  <>
    <Band
      title="Everyone can see"
      facts={[
        { name: 'USDT arrived', when: sheet.arrived.when, ...(sheet.arrived.value !== null && { value: sheet.arrived.value }) },
        { name: 'Payee', when: sheet.payee.when, ...(sheet.payee.is && { value: <Address address={payee} name="Payee" copy={copyText} /> }) },
      ]}
    />
    <p className="band-more">Time, ZEC sent and refund address stand in the payer's receipt.</p>
  </>
);

const Place = ({ action, check }: { action: SheetView['action']; check: () => Promise<void> }) =>
  action.at === 'check' ? (
    <Action>
      <CheckAgain kind="ink" check={check} />
    </Action>
  ) : (
    // As high as with the button to settle: money that arrives moves nothing.
    <div className="[&_.action-note]:min-h-[3lh] @min-[29rem]:[&_.action-note]:min-h-[2lh]">
      <Action note={action.note}>{action.text}</Action>
    </div>
  );

interface RequestSheetProps {
  id: string;
  entry: Entry;
  simulated: boolean;
  now: number | null;
  at: Settling | null;
  /** All that wait can be settled with one press over the list: that one is the main action. */
  besideAll: boolean;
  check: () => Promise<void>;
  finding: Finding | null;
  find: () => void;
  remove: () => boolean;
}

/** One request of the list: what was asked, what came, and what can be done. */
export function RequestSheet({ id, entry, simulated, now, at, besideAll, check, finding, find, remove }: RequestSheetProps) {
  const v = sheetOf(entry, simulated, now);
  const amount = (value: string | null): ReactNode => value ?? <Holding like={v.amount} name={READ} />;
  return (
    <div id={id}>
      <Sheet title="Request" state={v.state && <Mark state={v.state.mark}>{v.state.word}</Mark>} band={<WhatEveryoneSees sheet={v} payee={entry.terms.payee} />}>
        <Terms
          reference={v.reference ?? ''}
          amount={v.amount}
          unit="USDT"
          on="on BNB Chain"
          crossed="drawn"
          paid={isPaid(entry.state)}
          facts={[
            { name: "The payee's wallet", value: <Address address={entry.terms.payee} name="The payee's wallet" copy={copyText} /> },
            { name: v.expired ? 'Expired' : 'Expires', value: v.expires },
          ]}
        />
        <Row>
          <Facts
            as="columns"
            facts={[
              { name: 'Settled so far', value: amount(v.settledSoFar) },
              { name: 'Waiting now', value: amount(v.waitingNow) },
            ]}
          />
        </Row>
        {settlesHere({ at, on: 'requests', request: entry }) ? <Settle at={at} kind={besideAll ? 'outline' : 'gold'} on="requests" request={entry} /> : <Place action={v.action} check={check} />}
        {v.failed !== null && (
          <Row>
            <Notice mark="unknown" word="Could not check">
              {v.failed}
            </Notice>
          </Row>
        )}
        {/* The receipt says who paid what and when. There is none before money has come. */}
        {v.arrived.value !== null && (
          <Row>
            <FindReceipt find={finding?.id === entry.invoiceId ? finding.find : { at: 'idle' }} simulated={simulated} look={find} />
          </Row>
        )}
        <Row>
          <p className="mb-1 text-small text-ink-2">Address of this request</p>
          <Address address={entry.invoiceAddress} whole />
          <p className="mt-1 text-small text-ink-2">Valid on BNB Chain only.</p>
        </Row>
        <Row>
          <p className="mb-1 text-small text-ink-2">The link</p>
          <LinkText link={entry.payLink} />
          <div className="mt-2">
            <Copy text={entry.payLink} copy={copyText}>
              Copy the link
            </Copy>
          </div>
        </Row>
        <Row>
          <p className="text-small text-ink-2">In this list since {v.since}</p>
          {v.readAt !== null && <p className="text-small text-ink-2">Read from one node of BNB Chain {v.readAt}</p>}
          {v.remove !== 'no' && <Remove how={v.remove} link={entry.payLink} remove={remove} />}
        </Row>
      </Sheet>
    </div>
  );
}

/** The place of a request before anything was read, in the static HTML too. */
export const HeldSheet = () => (
  <Sheet title="Request" band={<Band title="Everyone can see" facts={[{ name: 'USDT arrived', when: 'being read' }, { name: 'Payee', when: 'being read' }]} />}>
    <Terms
      reference={<Holding like="Server rent, January" name={READ} />}
      amount={<Holding like="00.00" name={READ} />}
      unit="USDT"
      on="on BNB Chain"
      crossed="drawn"
      facts={[{ name: 'Expires', value: <Holding like="5 Jan 2027, 12:00 UTC" name={READ} /> }]}
    />
    <Row>
      <Facts
        as="columns"
        facts={[
          { name: 'Settled so far', value: <Holding like="00.00 USDT" name={READ} /> },
          { name: 'Waiting now', value: <Holding like="00.00 USDT" name={READ} /> },
        ]}
      />
    </Row>
  </Sheet>
);
