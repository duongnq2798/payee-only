// One term of a receipt that was paid is changed, and everything that follows from it stands in one window: the amount, the
// gate that the checks shut, the address, the verdict. What is known and said is cheat.ts.
import { useAnnounce } from '../ground/announce.tsx';
import { day, shortHex } from '../ground/format.ts';
import { InPlace } from '../kit/index.ts';
import { Drawing } from '../kit/mark.tsx';
import { GATE_NAMES } from '../path/index.ts';
import { Kept, Written } from '../shared/Kept.tsx';
import { CentGate } from './CentGate.tsx';
import { cheatView, type CheatSnapshot } from './cheat.ts';
import { FIRST } from './first.ts';
import { Sign, type SignName } from './Sign.tsx';
import { Turning } from './Turning.tsx';
import type { CheatActions } from './useCheat.ts';

const Press = ({ name, sign, onPress }: { name: string; sign: SignName; onPress: () => void }) => (
  <button type="button" aria-label={name} className="cent-press" onClick={onPress}>
    <Sign of={sign} />
  </button>
);

/** A line may end after three points, and then it tears a shortened address in two. */
const whole = (text: string): string => text.replaceAll('\u2026', '\u2026\u2060');
/** As long as the longest answer: its place is there before it comes. */
const ROOM = `Refused by this check: The route's record. The record names another address, ${shortHex(FIRST.address)}, and another amount, 48.50 USDT.`;

export function Cent({ snapshot, actions }: { snapshot: CheatSnapshot; actions: CheatActions }) {
  const { typed, looked, verdict } = snapshot;
  const { mark, headline, why, said, busy, wrong, changed, state } = cheatView(snapshot);
  useAnnounce(changed.any && !busy ? said : null);
  // Shut is a gate only once the checks have named it. Until then the gold waits before it.
  const gate = state === 'paid' ? 'open' : state === 'refused' ? 'shut' : 'waits';
  const name = gate === 'shut' && verdict.by ? GATE_NAMES[verdict.by.id] : 'Six checks';
  const address = looked ? looked.address : verdict.address;
  return (
    <section aria-labelledby="cent" translate="no" className="scene cent px-frame" data-gate={gate} onPointerDown={actions.touch} onFocus={actions.touch}>
      <div className="cent-head">
        <h2 id="cent" className="text-section">
          One cent more is another address
        </h2>
        <span className="example-tag">Example</span>
      </div>
      <div className="cent-stage">
        {/* Hollow: asked, and not paid. */}
        <div role="group" aria-label="Amount in USDT" className="cent-amount" data-hollow={state !== 'paid' || undefined} onPointerEnter={actions.touch}>
          <div className="cent-value" data-chars={Math.min(typed.amount.length, 10)}>
            <input
              aria-label="Amount in USDT"
              aria-invalid={wrong || undefined}
              aria-describedby={wrong ? 'cent-why' : undefined}
              type="text"
              inputMode="decimal"
              autoComplete="off"
              size={1}
              value={typed.amount}
              onChange={(e) => actions.type(e.target.value)}
            />
          </div>
          <p className="cent-unit">
            <b>USDT</b> <span>on BNB Chain</span>
          </p>
          <Press name="One cent less" sign="less" onPress={() => actions.amount(-1)} />
          <Press name="One cent more" sign="more" onPress={() => actions.amount(1)} />
        </div>
        <div className="cent-picture" aria-hidden="true">
          {import.meta.env.SSR || import.meta.env.DEV ? (
            <Written id="cent">
              <CentGate />
            </Written>
          ) : (
            <Kept id="cent" />
          )}
          {/* A new one, not an old one that grew to the left. */}
          <p key={name} className="cent-name">
            {name}
          </p>
        </div>
      </div>
      <div className="cent-row">
        <p>Address of the request</p>
        {/* Its place is kept. Without the focus in it, it goes when there is nothing to put back. */}
        <button type="button" className="cent-back" aria-disabled={!changed.any || undefined} tabIndex={changed.any ? 0 : -1} onClick={() => changed.any && actions.back()}>
          Put it back
        </button>
      </div>
      {/* While the rules are on their way, the address before stands there, paler. */}
      <p className="cent-address" data-old={looked === null || undefined}>
        {address ? <Turning address={address} /> : <span className="cent-none">It appears again as soon as the terms are right.</span>}
      </p>
      <div className="cent-end">
        <div>
          <p className="cent-verdict" data-state={state} data-busy={busy || undefined}>
            <Drawing state={mark} gold={state === 'paid'} />
            <span>{headline}</span>
          </p>
          <div className="cent-why">
            <InPlace room={<p>{whole(ROOM)}</p>}>
              <p id="cent-why">{whole(why)}</p>
            </InPlace>
          </div>
        </div>
        <div className="cent-others">
          <div role="group" aria-labelledby="cent-payee" data-changed={changed.payee || undefined}>
            <p id="cent-payee">Payee</p>
            <div className="cent-box">
              <button type="button" className="cent-press" aria-label={`Payee ${shortHex(typed.payee)}. ${changed.payee ? 'Put the first one back' : 'Change its last character'}`} onClick={actions.payee}>
                <span className="font-mono">{shortHex(typed.payee)}</span>
                <Sign of="other" />
              </button>
            </div>
          </div>
          <div role="group" aria-labelledby="cent-expiry" data-changed={changed.expiry || undefined}>
            <p id="cent-expiry">Expires</p>
            <div className="cent-box">
              <Press name="One day earlier" sign="less" onPress={() => actions.expiry(-1)} />
              <output>{day(Date.parse(`${typed.expiry}Z`))}</output>
              <Press name="One day later" sign="more" onPress={() => actions.expiry(1)} />
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
