import { useId, useLayoutEffect, useRef, type FormEvent, type ReactNode } from 'react';
import { LIMITS } from '@payeeonly/session';
import { copyText } from '../ground/copy.ts';
import { DEPLOYMENT } from '../ground/deployment.ts';
import { usdt } from '../ground/format.ts';
import type { PageProps } from '../ground/page.ts';
import { Action, Address, Beside, Button, Code, Copy, Face, Field, Fields, Folded, InPlace, Mark, NothingPublic, Notice, Row, Sheet } from '../kit/index.ts';
import { pathOf } from '../pages.ts';
import { PageFrame, Standing } from '../shared/index.ts';
import { LinkText } from './LinkText.tsx';
import { BUSY, DAYS, newView, type FieldName, type NewSnapshot, type NewView } from './new.ts';

interface NewActions {
  type(field: FieldName, value: string): void;
  leave(field: FieldName): void;
  /** So many days from now. */
  expireIn(days: number): void;
  fix(): void;
  another(): void;
}

const NEXT: ReadonlyArray<[what: string, more: string]> = [
  ['You send the link', 'Whoever has it can read the request.'],
  ['The payer approves one payment', 'In Noir Wallet, from shielded ZEC.'],
  ['The USDT arrives', 'At the address of this request. From there it can only go to you.'],
  ['You settle it, for a little BNB', 'One press moves it to your wallet. Anybody else can press it for you and pay the network fee.'],
];

const Left = ({ beside }: { beside: ReactNode }) => (
  <div className="grid gap-8 min-[60rem]:gap-12">
    <div className="grid gap-4">
      <h1 className="text-headline">Request a payment</h1>
      <p className="max-w-text text-lead">Ask for an exact amount in USDT on BNB Chain and send the link. The payer pays from shielded ZEC, and the money can only go to your wallet.</p>
    </div>
    <section>
      <h2 className="pb-3 text-title">What happens next</h2>
      <ol>
        {NEXT.map(([what, more], i) => (
          <li key={what} className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-3 border-t border-line py-3">
            <span aria-hidden="true" className="font-mono text-ink-2">
              {i + 1}
            </span>
            <span>
              <span className="font-medium">{what}</span>
              <span className="block text-ink-2">{more}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
    {beside}
  </div>
);

/** The first is the longer one: its room is kept. */
const WHERE = {
  computed: 'In use once the terms are fixed. Money sent to it before that could never be moved.',
  inUse: 'Valid on BNB Chain only. USDT sent to it on another network cannot be recovered.',
};

/** The address of this request, at one place from the first letter on. Until the terms are fixed nobody can take it from here. */
const RequestAddress = ({ address }: { address: NewView['address'] }) => (
  <Row name="Address of this request">
    <div className="grid gap-1">
      {address.at === 'missing' ? (
        // As high as every address.
        <InPlace room={<Address address={DEPLOYMENT.factory} whole />}>
          <p className="max-w-text text-ink-2">{address.text}</p>
        </InPlace>
      ) : (
        <div className={address.at === 'computed' ? 'text-ink-2 select-none' : undefined}>
          <Address address={address.address} whole />
        </div>
      )}
      <div className="text-small text-ink-2">
        <InPlace room={<p>{WHERE.computed}</p>}>
          <p>{address.at === 'in-use' ? WHERE.inUse : WHERE.computed}</p>
        </InPlace>
      </div>
    </div>
  </Row>
);

/** What the press made, under the main action: nothing over it has to move for it. */
const Made = ({ link, simulated, another }: { link: string; simulated: boolean; another: () => void }) => (
  <>
    <Row name="When the USDT has arrived">
      <p className="max-w-text">It waits at the address of this request. To settle it to your wallet, you or anybody else with this link needs a little BNB for the network fee.</p>
    </Row>
    <Row name="The link">
      <LinkText link={link} />
    </Row>
    <Row>
      <Button kind="outline" wide href={link} away={!simulated}>
        See what the payer sees
      </Button>
      <div className="mt-2">
        <Folded title="A code to scan">
          <div className="py-3">
            <Code text={link} name="Code of the pay link" />
          </div>
        </Folded>
      </div>
    </Row>
    <Row>
      <div className="flex flex-wrap gap-x-6">
        <Button kind="text" onPress={another}>
          Make another request
        </Button>
        <Button kind="text" href={pathOf(simulated ? 'demo/requests' : 'requests')}>
          Your requests
        </Button>
      </div>
    </Row>
  </>
);

const Days = ({ expireIn }: { expireIn?: NewActions['expireIn'] }) => (
  <div className="-mb-3 flex gap-6 text-small">
    {DAYS.map((days) => (
      <Button key={days} kind="text" onPress={() => expireIn?.(days)}>
        {days === 1 ? '1 day' : `${days} days`}
      </Button>
    ))}
  </div>
);

interface NewScreenProps extends PageProps {
  snapshot: NewSnapshot;
  actions: NewActions;
  /** Counts the presses that came too early: each brings the focus to the first field with a problem. */
  early: number;
  /** Counts the new starts: each brings the focus to the first field. */
  starts: number;
}

export function NewScreen({ name, band, beside, snapshot, actions, early, starts }: NewScreenProps) {
  const v = newView(snapshot);
  const { simulated } = snapshot;
  const why = useId();
  const form = useRef<HTMLFormElement>(null);
  useLayoutEffect(() => {
    if (early > 0) form.current?.querySelector<HTMLElement>('[aria-invalid]')?.focus();
  }, [early]);
  useLayoutEffect(() => {
    if (starts > 0) form.current?.querySelector<HTMLElement>('input, textarea')?.focus();
  }, [starts]);
  const field = (at: FieldName) => ({ ...v.fields[at], fixed: v.fixed, onChange: (value: string) => actions.type(at, value), onLeave: () => actions.leave(at) });
  const submit = (e: FormEvent): void => {
    e.preventDefault();
    if (v.action.at === 'fix' && !v.action.busy && !v.action.off) actions.fix();
  };
  return (
    <PageFrame name={name} band={band}>
      <Beside text={<Left beside={beside} />}>
        <Sheet
          title={v.title}
          state={v.state && <Mark state={v.state.mark}>{v.state.word}</Mark>}
          band={<NothingPublic title="Everyone can see: nothing yet.">This request is written on no chain.</NothingPublic>}
        >
          <form ref={form} noValidate onSubmit={submit}>
            {v.standing === 'above' && (
              <Row>
                <Standing id={why} simulated={simulated} deployed={null} />
              </Row>
            )}
            <Face crossed={v.fixed ? 'drawing' : 'no'}>
              <Fields>
                <Field kind="text" label="Reference" hint="What it is for. The payer reads it" placeholder={v.fixed ? 'No reference' : ''} {...field('reference')} />
                <Field kind="amount" label="Amount" hint={`${usdt(LIMITS.minRequest)} to ${usdt(LIMITS.maxRequest)}`} placeholder="0.00" unit="USDT" on="on BNB Chain" {...field('amount')} />
              </Fields>
            </Face>
            <Row>
              <Fields>
                <div>
                  <Field kind="address" label="Your wallet on BNB Chain" hint={v.payeeHint} placeholder="0x" {...field('payee')} />
                  {v.careful && <p className="mt-1 text-small">{v.careful}</p>}
                </div>
                {/* Before the script runs there is no moment yet, and the browser would write its own kind of date there. */}
                <div className={snapshot.typed.expiry === '' && snapshot.check === null ? '[&_.field-input]:text-transparent' : undefined}>
                  <Field kind="moment" label={v.fixed ? 'Expires' : 'Expires, in UTC'} {...(v.local !== null && { hint: v.local })} {...field('expiry')} />
                  <InPlace room={<Days />}>{v.fixed ? <p className="text-small text-ink-2">{v.local}</p> : <Days expireIn={actions.expireIn} />}</InPlace>
                </div>
              </Fields>
            </Row>
            <RequestAddress address={v.address} />
            <Action note={v.note}>
              {v.action.at === 'fix' ? (
                <Button submit wide busy={v.action.busy} busyWord={BUSY} offBy={v.action.off ? why : undefined}>
                  {v.action.label}
                </Button>
              ) : (
                <Copy text={v.created?.payLink ?? ''} copy={copyText} kind="ink" wide>
                  Copy the link
                </Copy>
              )}
              {v.standing === 'action' && <Standing simulated={simulated} deployed="" />}
              {v.notice && (
                <div className="reason max-w-none">
                  <Notice mark={v.notice.mark} word={v.notice.word}>
                    {v.notice.text}
                  </Notice>
                </div>
              )}
            </Action>
          </form>
          {v.created && <Made link={v.created.payLink} simulated={simulated} another={actions.another} />}
        </Sheet>
      </Beside>
    </PageFrame>
  );
}
