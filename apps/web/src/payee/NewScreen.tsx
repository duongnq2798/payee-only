import { useId, useLayoutEffect, useRef, type FormEvent } from 'react';
import { LIMITS } from '@payeeonly/session';
import { copyText } from '../ground/copy.ts';
import { EXAMPLE } from '../example/draft.ts';
import { DEPLOYMENT } from '../ground/deployment.ts';
import { usdt } from '../ground/format.ts';
import type { PageProps } from '../ground/page.ts';
import { Action, Address, Button, Copy, Face, Field, Fields, InPlace, Mark, NothingPublic, Notice, Plain, Row, Sheet, Strokes } from '../kit/index.ts';
import { Code } from '../kit/code.tsx';
import { pathOf } from '../pages.ts';
import { PaymentPath } from '../path/index.ts';
import { PageFrame, Standing } from '../shared/index.ts';
import { aroundOf } from '../shared/head.tsx';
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
  ['The payer approves one payment', 'In their Zcash wallet, from shielded ZEC.'],
  ['The USDT arrives', 'At the address of this request. From there it can only go to you.'],
  ['You settle it, for a little BNB', 'One press moves it to your wallet. Anybody else can press it for you and pay the network fee.'],
];

/** The four things that follow, on the line of the money that the list of requests draws too: it ends behind the strokes. */
const Next = () => (
  <section className="new-next">
    <h2 className="text-title">What happens next</h2>
    <ol>
      {NEXT.map(([what, more], i) => (
        <li key={what}>
          {i === NEXT.length - 1 && <Strokes />}
          <span className="font-medium">{what}</span>
          <span className="text-ink-2">{more}</span>
        </li>
      ))}
    </ol>
  </section>
);

/** The first is the longer one: its room is kept. */
const WHERE = {
  computed: 'In use once the request is created. Money sent to it before that could never be moved.',
  inUse: 'Valid on BNB Chain only. USDT sent to it on another network cannot be recovered.',
};

/** The address of this request, at one place from the first letter on. Until the terms are fixed nobody can take it from here. */
const RequestAddress = ({ address }: { address: NewView['address'] }) => (
  <Row>
    <p className="text-small text-ink-2">Address of this request</p>
    <div className="mt-1 grid gap-1">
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

/** What the press made, under the terms: the link is the same request once more. Nothing over it has to move for it. */
const Made = ({ link, simulated, another }: { link: string; simulated: boolean; another: () => void }) => (
  <div className="new-made">
    <Code text={link} name="Code of the pay link" />
    <div>
      <p className="text-small text-ink-2">The link</p>
      <LinkText link={link} />
      <div className="mt-3 mb-3">
        <Button kind="outline" href={link} away={!simulated}>
          See what the payer sees
        </Button>
      </div>
      <div className="flex flex-wrap gap-x-6">
        <Button kind="text" onPress={another}>
          Make another request
        </Button>
        <Button kind="text" href={pathOf(simulated ? 'demo/requests' : 'requests')}>
          Your requests
        </Button>
      </div>
    </div>
  </div>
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
    <PageFrame name={name} {...aroundOf(name)} band={band}>
      {/* What is asked is typed at the left in its full size. The sheet beside it shows what that makes. */}
      <div className="new">
        <h1 className="new-title text-section">Request a payment</h1>
        <p className="new-lead max-w-text text-lead" data-over={v.fixed || undefined}>Ask for an exact amount in USDT on BNB Chain and send the link. The payer pays from shielded ZEC, and the money can only go to your wallet.</p>
        <form ref={form} noValidate onSubmit={submit} className="contents">
          <div className="new-terms" data-hollow="">
            {v.standing === 'above' && (
              <div className="new-standing">
                <Standing id={why} simulated={simulated} deployed={null} />
              </div>
            )}
            <Plain>
              <Face crossed={v.fixed ? 'drawing' : 'no'}>
                <Fields>
                  <Field kind="text" label="Reference" hint="What it is for. The payer reads it" placeholder={v.fixed ? 'No reference' : ''} room={simulated ? EXAMPLE.reference : undefined} {...field('reference')} />
                  <Field kind="amount" label="Amount" hint={`${usdt(LIMITS.minRequest)} to ${usdt(LIMITS.maxRequest)}`} placeholder="0.00" unit="USDT" on="on BNB Chain" {...field('amount')} />
                </Fields>
              </Face>
              <Row>
                <Fields>
                  <div>
                    <Field kind="address" label="Your wallet on BNB Chain" hint={v.payeeHint} placeholder="0x" room={DEPLOYMENT.factory} {...field('payee')} />
                    {v.careful && <p className="new-under mt-1 text-small">{v.careful}</p>}
                  </div>
                  {/* Before the script runs there is no moment yet, and the browser would write its own kind of date there. */}
                  <div className={snapshot.typed.expiry === '' && snapshot.check === null ? '[&_.field-input]:text-transparent' : undefined}>
                    <Field kind="moment" label={v.fixed ? 'Expires' : 'Expires, in UTC'} {...(v.local !== null && { hint: v.local })} {...field('expiry')} />
                    <div className="new-under">
                      <InPlace room={<Days />}>{v.fixed ? <p className="text-small text-ink-2">{v.local}</p> : <Days expireIn={actions.expireIn} />}</InPlace>
                    </div>
                  </div>
                </Fields>
              </Row>
            </Plain>
          </div>
          <div className="new-sheet">
            <Sheet
              title={v.title}
              state={v.state && <Mark state={v.state.mark}>{v.state.word}</Mark>}
              band={<NothingPublic title="Everyone can see: nothing yet.">This request is written on no chain.</NothingPublic>}
            >
              <PaymentPath view="card" address={v.address.at === 'missing' ? null : v.address.address} className="path-on-sheet new-path" />
              <RequestAddress address={v.address} />
              <Action note={v.note}>
                {v.action.at === 'fix' ? (
                  <Button kind="gold" submit wide busy={v.action.busy} busyWord={BUSY} offBy={v.action.off ? why : undefined}>
                    {v.action.label}
                  </Button>
                ) : (
                  <Copy text={v.created?.payLink ?? ''} copy={copyText} kind="gold" wide>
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
              {v.created && (
                <Row name="When the USDT has arrived">
                  <p className="max-w-text">It waits at the address of this request. To settle it to your wallet, you or anybody else with this link needs a little BNB for the network fee.</p>
                </Row>
              )}
            </Sheet>
          </div>
        </form>
        {v.created && <Made link={v.created.payLink} simulated={simulated} another={actions.another} />}
        {beside && <div className="new-beside">{beside}</div>}
        <Next />
      </div>
    </PageFrame>
  );
}
