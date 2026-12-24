// Four refusals in the words of the app. The sentences come from the sessions, so they are the ones that a person meets.
import { LINK_REFUSED, TEXTS } from '@payeeonly/session';
import { useState, type ReactNode } from 'react';
import { useAnnounce } from '../ground/announce.tsx';
import { Button, Field, InPlace, Mark } from '../kit/index.ts';
import { WRONG_CHARACTER } from './first.ts';
import { TYPED } from './hero.ts';
import { Section } from './Section.tsx';
import { useLook } from './useLook.ts';

const REFUSED: ReadonlyArray<{ title: string; when: string; text: string }> = [
  { title: 'The price moved', when: 'Between looking and paying, ZEC lost value.', text: TEXTS.PRICE_MOVED() },
  { title: 'The wallet was asked already', when: 'The page was closed in the middle, and somebody presses Pay again.', text: TEXTS.NOT_NOW(false, false) },
  { title: 'The link hides a character', when: 'The reference looks right on the screen, and is another one.', text: LINK_REFUSED.REFERENCE_HIDDEN_CHARACTER },
];

const Row = ({ title, when, children }: { title: string; when: string; children: ReactNode }) => (
  <li className="grid gap-x-12 gap-y-4 border-t border-line py-6 min-[60rem]:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
    <div>
      <h3 className="text-title">{title}</h3>
      <p className="mt-1 max-w-text">{when}</p>
    </div>
    <div className="rounded-sheet bg-sheet p-4 min-[29rem]:p-6">{children}</div>
  </li>
);

const Refused = ({ children }: { children: string }) => (
  <>
    <p className="font-medium">
      <Mark state="refused">Refused</Mark>
    </p>
    <p className="mt-1 max-w-text">{children}</p>
  </>
);

/** An address in capital and small letters checks itself. One character that is wrong breaks it. */
function TryAnAddress() {
  const [payee, setPayee] = useState(TYPED.payee);
  const { look, failed, ask } = useLook();
  // The two addresses of the button are known beforehand. For any other the rules have to come first.
  const known = payee === TYPED.payee ? null : payee === WRONG_CHARACTER.address ? WRONG_CHARACTER.text : undefined;
  const problem = known !== undefined ? known : look ? (look({ ...TYPED, payee }).problems.payee ?? null) : undefined;
  useAnnounce(problem ? `Refused. ${problem}` : null);
  return (
    <div translate="no" className="grid gap-4" onFocus={ask}>
      <Field kind="address" label="The payee's wallet" value={payee} onChange={(v) => (ask(), setPayee(v))} problem={null} />
      {/* The place of the refusal is there before it comes. */}
      <InPlace room={<Refused>{WRONG_CHARACTER.text}</Refused>}>
        {problem === undefined ? (
          <p className="font-medium">{failed ? <Mark state="unknown">Could not load</Mark> : <Mark state="now">Checking</Mark>}</p>
        ) : problem ? (
          <Refused>{problem}</Refused>
        ) : (
          <>
            <p className="font-medium">
              <Mark state="done">Fits</Mark>
            </p>
            <p className="mt-1 max-w-text">Capital and small letters fit together. They follow from the address itself, so one wrong character almost always breaks them.</p>
          </>
        )}
      </InPlace>
      <div>
        <Button kind="outline" onPress={() => setPayee(payee === TYPED.payee ? WRONG_CHARACTER.address : TYPED.payee)}>
          {payee === TYPED.payee ? 'Change one character' : 'Put it back'}
        </Button>
      </div>
    </div>
  );
}

export const Refusals = () => (
  <Section dark title="What is wrong is refused before anything is sent" lead="Four examples, in the words that the app shows.">
    <ul className="border-b border-line">
      <Row title="One character of the address is wrong" when="Capital and small letters of an address check each other. Try it.">
        <TryAnAddress />
      </Row>
      {REFUSED.map(({ title, when, text }) => (
        <Row key={title} title={title} when={when}>
          <Refused>{text}</Refused>
        </Row>
      ))}
    </ul>
  </Section>
);
