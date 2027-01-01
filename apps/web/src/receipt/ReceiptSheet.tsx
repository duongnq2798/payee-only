import type { ReceiptSnapshot } from '@payeeonly/session';
import type { ReactNode } from 'react';
import { copyText } from '../ground/copy.ts';
import { moment, shownReference, usdt } from '../ground/format.ts';
import { zcashTx } from '../ground/links.ts';
import { Action, Address, Button, Copy, Facts, Holding, InPlace, Link, Machine, Mark, Plain, Row, Sheet, Terms } from '../kit/index.ts';
import { PaymentPath } from '../path/index.ts';
import { isPaid } from '../shared/request.ts';
import { SettleRoomOfOne, Transaction } from '../shared/Settle.tsx';
import { settlePlace } from '../shared/settling.ts';
import { Everyone, Settle, SixChecks, gatesOf, type Settling } from '../shared/index.ts';
import { blockWords, type BlockView } from './block.ts';
import type { Original } from './cheat.ts';
import { PayerRow } from './PayerRow.tsx';
import type { ReceiptView } from './view.ts';
import { toCheat } from './TryToCheat.tsx';
import { ChainRow, VerdictRow } from './VerdictRow.tsx';

export interface ReceiptSheetProps {
  receipt: ReceiptSnapshot | null;
  view: ReceiptView;
  /** The last result, while a check that somebody pressed runs: its place is kept. */
  before: ReceiptView | null;
  settling: Settling | null;
  /** What this browser found out about the block of the Zcash transaction. Null: nothing to say. */
  block: BlockView | null;
  onCheck: () => void;
  onPrint: () => void;
  /** The hand of the simulation. */
  beside?: ((settled: boolean) => ReactNode) | undefined;
}

/** Then the row of BNB Chain right above, or the verdict itself, names the sum that moved. */
const isSettled = (r: ReceiptSnapshot | null): boolean => !!r?.invoice && r.invoice.totalPaid > 0n && r.invoice.pending === 0n;

/** Settled here, all of it in one transaction: what BNB Chain says of the request then stands where the button was. */
function settledBy(receipt: ReceiptSnapshot | null, at: Settling | null): string | null {
  if (receipt?.link.at !== 'ok' || !isSettled(receipt)) return null;
  const says = settlePlace(at, { on: 'r', request: { ...receipt.link, state: receipt.invoice } })?.says;
  return says?.at === 'done' && says.lines[0]?.swept === receipt.invoice?.totalPaid ? says.hash : null;
}

/** The link of this page: with the signature, when it came with one. */
const linkHere = (link: Original): string => link.proofLink ?? link.receiptLink;

const VERDICT = 'verdict';
/** Brings a person to the one line that the page is for. */
export function toVerdict(): void {
  window.scrollTo(0, 0);
  document.getElementById(VERDICT)?.focus({ preventScroll: true });
}

const held = (like: string, machine = false) => <Holding name="Being read" like={like} machine={machine} />;
/** 64 characters that break where the line ends, as a transaction id does. */
const AN_ID = '0'.repeat(64);

function Asked({ link, simulated, paid }: { link: Original | null; simulated: boolean; paid: boolean }) {
  return (
    <Terms
      reference={link ? shownReference(link.terms.reference, simulated) : held('What it was paid for', true)}
      amount={link ? usdt(link.terms.amount) : held('00.00')}
      unit="USDT"
      on="on BNB Chain"
      crossed="drawn"
      paid={paid}
      facts={[
        { name: "The payee's wallet", value: link ? <Address address={link.terms.payee} name="The payee's wallet" copy={copyText} /> : held('0x0000…0000', true) },
        { name: 'Expires', value: link ? moment(Number(link.terms.expiry) * 1000) : held('being read from the link') },
      ]}
    />
  );
}

/** What the payment is known by on the two chains. The transaction id stands whole: it is what goes into the books. */
function Known({ link, simulated }: { link: Original | null; simulated: boolean }) {
  const id = link && <Machine>{link.zcashTxid}</Machine>;
  return (
    // The two short addresses stand beside their names, and the whole id under its own.
    <div className="text-small [&_div:not(:last-child)>dt]:basis-[min(11rem,100%)] [&_div:last-child>dt]:basis-full">
      <Row>
        <Facts
          facts={[
            { name: 'Address of this request', value: link ? <Address address={link.invoiceAddress} name="Address of this request" copy={copyText} /> : held('0x0000…0000', true) },
            { name: 'Deposit address on Zcash', value: link ? <Address address={link.depositAddress} name="Deposit address on Zcash" copy={copyText} /> : held('t10000…0000', true) },
            {
              name: 'Transaction id on Zcash',
              value:
                link === null ? <span className="[overflow-wrap:anywhere]">{held(AN_ID, true)}</span>
                : simulated ? id
                : (
                  <Link href={zcashTx(link.zcashTxid)} away>
                    {id}
                  </Link>
                ),
            },
          ]}
        />
      </Row>
    </div>
  );
}

export function ReceiptSheet({ receipt, view, before, settling, block, onCheck, onPrint, beside }: ReceiptSheetProps) {
  const link = receipt?.link.at === 'ok' ? receipt.link : null;
  const simulated = receipt?.simulated ?? false;
  const { head, action } = view;
  const by = settledBy(receipt, settling);
  const again = (wide: boolean) => (
    <Button kind={wide ? 'ink' : 'outline'} wide={wide} busy={head.word === 'Checking'} busyWord="Checking" onPress={onCheck}>
      Check again
    </Button>
  );
  return (
    <div className="receipt">
      <div className="receipt-top">
        <h1 className="text-title">Receipt</h1>
        <div id={VERDICT} tabIndex={-1} className="receipt-verdict">
          <VerdictRow view={view} before={before} />
        </div>
      </div>
      <div className="receipt-side">
        <Plain>
          <Asked link={link} simulated={simulated} paid={isPaid(receipt?.invoice)} />
        </Plain>
        <PayerRow receipt={receipt} />
        {by === null ? (
          <ChainRow view={view} before={before} />
        ) : (
          <InPlace room={<SettleRoomOfOne />}>
            <ChainRow view={view} before={before} by={<span className="inline-block">Transaction <Transaction hash={by} simulated={simulated} /></span>} />
          </InPlace>
        )}
        {action !== null && by === null && (
          <div className="print:hidden">
            {action === 'settle' && link && <Settle at={settling} on="r" told={isSettled(receipt)} request={{ ...link, state: receipt?.invoice ?? null }} />}
            {action === 'check' && <Action>{again(true)}</Action>}
          </div>
        )}
        {/* Before the page runs a press would do nothing: only the place of the buttons is there. */}
        <div className={`print:hidden${receipt ? '' : ' invisible'}`}>
          <div className="receipt-presses">
            {action !== 'check' && again(false)}
            {link ? (
              <Copy text={linkHere(link)} copy={copyText}>
                Copy the link
              </Copy>
            ) : (
              <Button kind="outline">Copy the link</Button>
            )}
            <Button kind="outline" onPress={onPrint}>
              Print or save as PDF
            </Button>
            {/* It stands under the receipt. A link to a place would take the receipt out of the address. */}
            <Button kind="outline" onPress={toCheat}>
              Try to cheat
            </Button>
          </div>
        </div>
      </div>
      <div className="receipt-band">
        <Everyone receipt={receipt} />
      </div>
      <div className="receipt-checks">
        <PaymentPath view="card" checks={gatesOf(receipt)} address={link?.invoiceAddress ?? null} paidTo={link?.invoiceAddress ?? null} run />
        <Sheet
          title="Six checks"
          // The time may take two lines where the letters are large.
          state={head.mark ? <Mark state={head.mark}>{head.word}</Mark> : <span className="max-w-[calc(100cqi-2rem)]">{head.word}</span>}
        >
          <SixChecks receipt={receipt} block={block && blockWords(block)} />
        </Sheet>
      </div>
      <div className="receipt-ids">
        <Plain>
          <Known link={link} simulated={simulated} />
          {link && (
            <div className="hidden print:block">
              <Row>
                <div className="text-mark">
                  <p className="text-ink-2">Anyone can check this receipt again with its link</p>
                  <Machine>{linkHere(link)}</Machine>
                </div>
              </Row>
            </div>
          )}
        </Plain>
        {beside && <div className="print:hidden">{beside(isSettled(receipt))}</div>}
      </div>
    </div>
  );
}
