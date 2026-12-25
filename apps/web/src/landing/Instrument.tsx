import type { ReactNode } from 'react';
import { useAnnounce } from '../ground/announce.tsx';
import { day, shortHex } from '../ground/format.ts';
import { InPlace } from '../kit/index.ts';
import { Drawing } from '../kit/mark.tsx';
import type { CheatView } from './cheat.ts';
import { FIRST } from './first.ts';
import type { Typed } from './run.ts';
import type { CheatActions } from './useCheat.ts';

const SIGNS = { less: 'M3 8h10', more: 'M3 8h10M8 3v10', other: 'M2.5 5.5h10M9.5 2.5l3 3-3 3M13.5 10.5h-10M6.5 7.5l-3 3 3 3' };
const Sign = ({ of }: { of: keyof typeof SIGNS }) => (
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
    <path d={SIGNS[of]} fill="none" stroke="currentColor" strokeWidth="1.5" />
  </svg>
);

/** One term: its name, and a box with what can be pressed around the value. */
const Dial = ({ name, id, changed, children }: { name: string; id: string; changed: boolean; children: ReactNode }) => (
  <div role="group" aria-labelledby={id} className="dial" data-dial={id} data-changed={changed || undefined}>
    <p id={id} className="dial-name">
      {name}
    </p>
    <div className="dial-box">{children}</div>
  </div>
);
const Press = ({ name, sign, onPress }: { name: string; sign: keyof typeof SIGNS; onPress: () => void }) => (
  <button type="button" aria-label={name} className="dial-press" onClick={onPress}>
    <Sign of={sign} />
  </button>
);

/** As long as the longest answer: its place is there before it comes. */
const ROOM = `Refused by this check: The route's record. The record names another address, ${shortHex(FIRST.address)}, and another amount, 48.50 USDT.`;

interface InstrumentProps {
  typed: Typed;
  view: CheatView;
  actions: CheatActions;
}

/** A receipt of the example that was paid, with three of its terms to change. The verdict is that of the six checks. */
export function Instrument({ typed, view, actions }: InstrumentProps) {
  const { mark, headline, why, busy, wrong, changed, state } = view;
  useAnnounce(changed.any && !busy ? headline : null);
  return (
    <section aria-label="A receipt to change" translate="no" className="instrument" onFocus={actions.touch} onPointerDown={actions.touch}>
      <div className="instrument-head">
        <p>
          Receipt <span className="instrument-chip">Example</span>
        </p>
        {/* Its place is kept. Without the focus in it, it goes when there is nothing to put back. */}
        <button type="button" className="instrument-back" aria-disabled={!changed.any || undefined} tabIndex={changed.any ? 0 : -1} onClick={() => changed.any && actions.back()}>
          Put it back
        </button>
      </div>
      <p className="instrument-verdict" data-state={state} data-busy={busy || undefined}>
        <Drawing state={mark} gold={state === 'paid'} />
        <span>{headline}</span>
      </p>
      <div className="instrument-why">
        <InPlace room={<p>{ROOM}</p>}>
          <p id="why">{why}</p>
        </InPlace>
      </div>
      <div className="dials">
        <Dial name="Amount in USDT" id="dial-amount" changed={changed.amount}>
          <Press name="One cent less" sign="less" onPress={() => actions.amount(-1)} />
          <input
            aria-labelledby="dial-amount"
            aria-invalid={wrong || undefined}
            aria-describedby={wrong ? 'why' : undefined}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            size={1}
            value={typed.amount}
            onChange={(e) => actions.type(e.target.value)}
          />
          <Press name="One cent more" sign="more" onPress={() => actions.amount(1)} />
        </Dial>
        <Dial name="Payee" id="dial-payee" changed={changed.payee}>
          <button type="button" className="dial-press dial-whole" aria-label={`Payee ${shortHex(typed.payee)}. ${changed.payee ? 'Put the first one back' : 'Change its last character'}`} onClick={actions.payee}>
            <span className="font-mono">{shortHex(typed.payee)}</span>
            <Sign of="other" />
          </button>
        </Dial>
        <Dial name="Expires" id="dial-expiry" changed={changed.expiry}>
          <Press name="One day earlier" sign="less" onPress={() => actions.expiry(-1)} />
          <output>{day(Date.parse(`${typed.expiry}Z`))}</output>
          <Press name="One day later" sign="more" onPress={() => actions.expiry(1)} />
        </Dial>
      </div>
    </section>
  );
}
