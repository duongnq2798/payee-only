// What is refused, in the words of the app. The first can be tried, the others stand beside it (Others.tsx).
import { useState } from 'react';
import { useAnnounce } from '../ground/announce.tsx';
import { Button, Field, InPlace, Mark } from '../kit/index.ts';
import { WRONG_CHARACTER } from './first.ts';
import { Kept, Written } from '../shared/Kept.tsx';
import { Others } from './Others.tsx';
import { TYPED } from './run.ts';
import { useLook } from './useLook.ts';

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

/** The second half of "What a request adds": it stands right under it. */
export const Refusals = () => (
  <section aria-labelledby="refused" className="px-frame refusals">
    <h2 id="refused" className="text-title">
      What is wrong is refused before anything is sent
    </h2>
    <div className="refusals-sides">
      <div className="refusals-plane">
        <h3 className="mb-4 font-medium">One character of the address is wrong</h3>
        <TryAnAddress />
      </div>
      {import.meta.env.SSR || import.meta.env.DEV ? (
        <Written id="refusals">
          <Others />
        </Written>
      ) : (
        <Kept id="refusals" />
      )}
    </div>
  </section>
);
