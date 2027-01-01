import type { ReceiptSnapshot } from '@payeeonly/session';
import type { ReactNode } from 'react';
import { useAnnounce } from '../ground/announce.tsx';
import { inUsdt, moment, usdt } from '../ground/format.ts';
import { Address, Button, Field, type MarkState } from '../kit/index.ts';
import { CHECK_GATES, PaymentPath } from '../path/index.ts';
import { gatesOf } from '../shared/index.ts';
import { tenTimes, type Forged, type Original, type Wanted } from './cheat.ts';
import { Said } from './VerdictRow.tsx';
import { BEING_CHECKED, receiptView } from './view.ts';

export interface TryToCheatProps {
  original: Original;
  wanted: Wanted;
  forged: Forged;
  /** Said once the field was left, or after the press. */
  problem: string | null;
  /** The second check, once the changed receipt was handed to it. Null: it was not. */
  result: { receipt: ReceiptSnapshot | null } | null;
  onType: (typed: string) => void;
  onLeave: () => void;
  onCheck: () => void;
  /** A fixed change, checked at once. */
  onPress: (wanted: Wanted) => void;
}

/** Before the press the picture shows only where the block has gone to. */
const UNCHECKED = gatesOf(null);

function outcomeOf(forged: Forged, result: TryToCheatProps['result']): { mark: MarkState; word: string; check: ReactNode } {
  if (forged.at !== 'changed') return { mark: 'waiting', word: 'Nothing is changed yet', check: <p>A changed receipt goes through the same six checks as the real one.</p> };
  if (result === null) return { mark: 'waiting', word: 'Not checked yet', check: <p>The changed terms already give another address. Check them to see what refuses the receipt.</p> };
  const { receipt } = result;
  const verdict = receiptView(receipt, { now: null, settles: 'no' }).verdict ?? BEING_CHECKED;
  const words = receipt?.check.at === 'done' ? receipt.check.words : null;
  const by = words?.checks.find((c) => c.id === words.why?.check);
  if (!by) return { mark: verdict.mark, word: verdict.headline, check: <p>{verdict.reasons.join(' ')}</p> };
  return {
    mark: verdict.mark,
    word: verdict.headline,
    check: (
      <>
        <p className="font-medium">
          {by.status === 'fail' ? 'Refused by this check' : 'It stops at this check'}: {by.title}
        </p>
        <p className="text-small text-ink-2">Expected: {by.expected}</p>
        <p className="text-small">Found: {by.found}</p>
      </>
    ),
  };
}

/** One beside the other. With large letters on a phone one stands under the other, and each says whose it is. */
const CELL = 'px-4 min-[30rem]:px-6 pb-3 @max-[16rem]:block';
const Side = ({ name }: { name: string }) => <span className="hidden text-small font-normal text-ink-2 @max-[16rem]:block">{name}</span>;

const ID = 'try-to-cheat';
/** Brings a person here. Whoever goes by keyboard goes on from the heading. */
export function toCheat(): void {
  const heading = document.getElementById(ID);
  heading?.focus({ preventScroll: true });
  heading?.scrollIntoView({ block: 'start' });
}

/** The same receipt with one of its terms changed, beside the one above. */
export function TryToCheat({ original, wanted, forged, problem, result, onType, onLeave, onCheck, onPress }: TryToCheatProps) {
  const { terms, invoiceAddress } = original;
  const outcome = outcomeOf(forged, result);
  useAnnounce(result && forged.at === 'changed' && outcome.mark !== 'now' ? `The changed receipt: ${outcome.word}` : null);
  const changed = forged.at === 'changed' ? forged : null;
  const rows: Array<[name: string, ours: ReactNode, theirs: ReactNode]> = [
    ['Amount', inUsdt(terms.amount), changed && changed.terms.amount !== terms.amount && inUsdt(changed.terms.amount)],
    ["The payee's wallet", <Address address={terms.payee} whole />, changed && changed.terms.payee !== terms.payee && <Address address={changed.terms.payee} whole />],
    ['Expires', moment(Number(terms.expiry) * 1000), changed && changed.terms.expiry !== terms.expiry && moment(Number(changed.terms.expiry) * 1000)],
    ['Address of this request', <Address address={invoiceAddress} whole />, changed && <Address address={changed.invoiceAddress} whole />],
  ];
  const presses: Array<[text: string, wanted: Wanted]> = [
    ['Ten times the amount', tenTimes(original)],
    ['Another payee', { change: 'payee' }],
    ['A later expiry', { change: 'expiry' }],
  ];
  return (
    <section aria-labelledby={ID} className="cheat">
      <div className="grid gap-6">
        <div className="grid gap-3">
          <h2 id={ID} tabIndex={-1} className="scroll-mt-24 text-section">
            Try to cheat
          </h2>
          <p className="max-w-text text-lead">Change the amount in this receipt. The checks run again on the changed one.</p>
        </div>
        <form
          noValidate
          className="grid gap-3"
          data-hollow={(wanted.change === 'amount' && forged.at !== 'same') || undefined}
          onSubmit={(e) => {
            e.preventDefault();
            onCheck();
          }}
        >
          <Field kind="amount" label="Amount in the receipt" value={wanted.change === 'amount' ? wanted.typed : usdt(terms.amount)} onChange={onType} onLeave={onLeave} problem={problem} unit="USDT" on="on BNB Chain" />
          <div>
            <Button kind="outline" submit>
              Check the changed receipt
            </Button>
          </div>
        </form>
        <div className="grid gap-2">
          <p className="text-small text-ink-2">Or change it with one press</p>
          <div className="flex flex-wrap gap-3">
            {presses.map(([text, w]) => (
              <Button key={text} kind="outline" onPress={() => onPress(w)}>
                {text}
              </Button>
            ))}
          </div>
        </div>
      </div>
      <div className="@container overflow-clip rounded-sheet bg-sheet shadow-(--shadow-light)">
        {/* From the press on there is room for the answer, so that nothing moves when it comes. */}
        <div className={`p-4 min-[30rem]:p-6 ${result ? 'min-h-[17rem] min-[30rem]:min-h-[11rem]' : ''}`}>
          <Said size={outcome.mark === 'waiting' ? 'text-title' : 'text-section'} mark={outcome.mark} headline={outcome.word} heading="p">
            {outcome.check}
          </Said>
        </div>
        {/* The block that the changed terms give, and the one that was paid. The light stops where the receipt is refused. */}
        <PaymentPath view="card" checks={result ? gatesOf(result.receipt) : UNCHECKED} address={changed?.invoiceAddress ?? invoiceAddress} paidTo={invoiceAddress} className="path-on-sheet" />
        <table className="w-full table-fixed text-left">
          <thead className="@max-[16rem]:hidden border-t border-line-sheet text-small text-ink-2">
            <tr>
              <th scope="col" className="px-4 min-[30rem]:px-6 py-3 font-normal">
                This receipt
              </th>
              <th scope="col" className="px-4 min-[30rem]:px-6 py-3 font-normal">
                The changed one
              </th>
            </tr>
          </thead>
          {rows.map(([name, ours, theirs]) => (
            <tbody key={name} className="border-t border-line-sheet">
              <tr>
                <th colSpan={2} scope="rowgroup" className="px-4 min-[30rem]:px-6 pt-3 text-small font-normal text-ink-2">
                  {name}
                </th>
              </tr>
              <tr className="align-top [&_.groups]:text-body">
                <td className={CELL}>
                  <Side name="This receipt" />
                  {ours}
                </td>
                <td className={`${CELL} font-medium`}>
                  <Side name="The changed one" />
                  {theirs || <span className="font-normal text-ink-2">The same</span>}
                </td>
              </tr>
            </tbody>
          ))}
        </table>
      </div>
    </section>
  );
}
