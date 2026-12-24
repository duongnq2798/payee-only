import type { ReceiptSnapshot } from '@payeeonly/session';
import { copyText } from '../ground/copy.ts';
import { moment, shownReference, usdt } from '../ground/format.ts';
import { zcashTx } from '../ground/links.ts';
import { Action, Address, Button, Copy, Facts, Holding, Link, Machine, Mark, Row, Sheet, Terms } from '../kit/index.ts';
import { Everyone, Settle, SixChecks, type Settling } from '../shared/index.ts';
import type { Original } from './cheat.ts';
import type { ReceiptView } from './view.ts';
import { toCheat } from './TryToCheat.tsx';
import { VerdictRow } from './VerdictRow.tsx';

export interface ReceiptSheetProps {
  receipt: ReceiptSnapshot | null;
  view: ReceiptView;
  /** The last result, while a check that somebody pressed runs: its place is kept. */
  before: ReceiptView | null;
  settling: Settling | null;
  onCheck: () => void;
  onPrint: () => void;
}

const VERDICT = 'verdict';
/** Brings a person to the one line that the page is for. */
export function toVerdict(): void {
  window.scrollTo(0, 0);
  document.getElementById(VERDICT)?.focus({ preventScroll: true });
}

const held = (like: string, machine = false) => <Holding name="Being read" like={like} machine={machine} />;
/** 64 characters that break where the line ends, as a transaction id does. */
const AN_ID = '0'.repeat(64);

function Asked({ link, simulated }: { link: Original | null; simulated: boolean }) {
  return (
    <Terms
      reference={link ? shownReference(link.terms.reference, simulated) : held('The reference of it', true)}
      amount={link ? usdt(link.terms.amount) : held('00.00')}
      unit="USDT"
      on="on BNB Chain"
      crossed="drawn"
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
    // On a phone the two short addresses stand beside their names.
    <div className="text-small [&_dt]:basis-full @max-[29rem]/sheet:[&_div:not(:last-child)>dt]:basis-[min(11rem,100%)]">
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

export function ReceiptSheet({ receipt, view, before, settling, onCheck, onPrint }: ReceiptSheetProps) {
  const link = receipt?.link.at === 'ok' ? receipt.link : null;
  const simulated = receipt?.simulated ?? false;
  const { head, action } = view;
  const again = (wide: boolean) => (
    <Button kind={wide ? 'ink' : 'outline'} wide={wide} busy={head.word === 'Checking'} busyWord="Checking" onPress={onCheck}>
      Check again
    </Button>
  );
  return (
    <Sheet
      level={1}
      title="Receipt"
      // The time may take two lines where the letters are large.
      state={head.mark ? <Mark state={head.mark}>{head.word}</Mark> : <span className="max-w-[calc(100cqi-2rem)]">{head.word}</span>}
      band={<Everyone receipt={receipt} />}
    >
      <div id={VERDICT} tabIndex={-1}>
        <VerdictRow view={view} before={before} />
      </div>
      <SixChecks
        receipt={receipt}
        side={
          <>
            <div className="print:grid print:grid-cols-[5fr_6fr]">
              <Asked link={link} simulated={simulated} />
              <div className="print:hidden">
                {action === 'settle' && link && <Settle at={settling} on="r" request={{ ...link, state: receipt?.invoice ?? null }} />}
                {action === 'check' && <Action>{again(true)}</Action>}
              </div>
              <Known link={link} simulated={simulated} />
            </div>
            {/* Before the page runs a press would do nothing: only the place of the buttons is there. */}
            <div className={`print:hidden ${receipt ? '' : 'invisible'}`}>
              <Row>
                <div className="grid grid-cols-2 gap-3 @min-[29rem]:flex @min-[29rem]:flex-wrap">
                  {action !== 'check' && again(false)}
                  {link ? (
                    <Copy text={link.receiptLink} copy={copyText}>
                      Copy the link
                    </Copy>
                  ) : (
                    <Button kind="outline">Copy the link</Button>
                  )}
                  <Button kind="outline" onPress={onPrint}>
                    Print or save as PDF
                  </Button>
                  {/* It stands under the sheet. A link to a place would take the receipt out of the address. */}
                  <Button kind="outline" onPress={toCheat}>
                    Try to cheat
                  </Button>
                </div>
              </Row>
            </div>
          </>
        }
      />
      {link && (
        <div className="hidden print:block">
          <Row>
            <div className="text-mark">
              <p className="text-ink-2">Anyone can check this receipt again with its link</p>
              <Machine>{link.receiptLink}</Machine>
            </div>
          </Row>
        </div>
      )}
    </Sheet>
  );
}
