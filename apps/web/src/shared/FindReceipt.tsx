import { LIMITS, type FindView, type Note } from '@payeeonly/session';
import { useEffect, useRef } from 'react';
import { copyText } from '../ground/copy.ts';
import { span } from '../ground/format.ts';
import { Button, Copy, Link, Notice } from '../kit/index.ts';

const Small = ({ children }: { children: string }) => <p className="max-w-text text-small text-ink-2">{children}</p>;

/** What the receipt says. Nothing about money that waits: the sheet around it says that, and goes on saying what is so after the settle. */
export const saidBy = ({ code, label }: Extract<FindView, { at: 'found' }>): string => (code === 'AWAITING_SETTLEMENT' ? '' : `${label}.`);

/** Who looks for it. The words of the session speak to the payee, who can ask the payer for the link. */
type Seeker = 'payee' | 'payer';
const TO_PAYER: Readonly<Record<string, string>> = {
  FIND_NOTHING: 'No receipt was found. The public index names no payment through the route of exactly this amount. The USDT has arrived all the same. The index can be behind, so look again later. A payment of another amount, or in parts, has no receipt.',
  FIND_UNREAD: 'No receipt was found, because a public service gave no complete answer. The USDT has arrived all the same. Look again later.',
};
/** Nothing is known then, not even that there is no receipt. */
const NOT_CHECKED = ['FIND_UNREAD', 'FIND_NOT_LOADED'];
const textOf = ({ code, text }: Note, seeker: Seeker): string => (seeker === 'payer' ? (TO_PAYER[code] ?? text) : text);

/** What is read out once the search has come to an end. */
export function saidByFinder(find: FindView | null, seeker: Seeker): string | null {
  if (find?.at === 'found') return `Receipt found. ${saidBy(find)}`;
  return find?.at === 'none' ? textOf(find.note, seeker) : null;
}

/** For a request that has got money: the payee need not wait for the payer to send the receipt, and who paid from a wallet
 *  that this page does not reach has no other way to it. */
export function FindReceipt(props: { find: FindView; simulated: boolean; look: () => void; seeker?: Seeker }) {
  const { at } = props.find;
  const place = useRef<HTMLDivElement>(null);
  /** The focus is in here, or was when what had it was taken away: no event tells of that. */
  const hasFocus = useRef(false);
  useEffect(() => {
    if (hasFocus.current && !place.current?.contains(document.activeElement)) place.current?.querySelector<HTMLElement>('a, button')?.focus({ preventScroll: true });
  }, [at]);
  return (
    <div ref={place} onFocus={() => (hasFocus.current = true)} onBlur={() => (hasFocus.current = false)}>
      <Found {...props} />
    </div>
  );
}

function Found({ find, simulated, look, seeker = 'payee' }: Parameters<typeof FindReceipt>[0]) {
  if (find.at === 'found') {
    return (
      <div className="grid justify-items-start gap-2">
        <p>
          <span className="font-medium">Receipt found.</span> {saidBy(find)}
        </p>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <Link href={find.receiptLink} away={!simulated}>
            Open the receipt
          </Link>
          <Copy text={find.receiptLink} copy={copyText}>
            Copy the receipt link
          </Copy>
        </div>
      </div>
    );
  }
  if (find.at === 'none') {
    return (
      <Notice
        mark="unknown"
        word={NOT_CHECKED.includes(find.note.code) ? 'Could not check' : 'Not found'}
        action={
          <Button kind="outline" onPress={look}>
            Look again
          </Button>
        }
      >
        {textOf(find.note, seeker)}
      </Notice>
    );
  }
  const index = simulated ? 'the simulated index' : 'ZecBlock, a public index,';
  return (
    <div className="grid justify-items-start gap-2">
      <Button kind="outline" busy={find.at === 'looking'} busyWord="Looking for the receipt" onPress={look}>
        Find the receipt
      </Button>
      <Small>
        {find.at === 'looking'
          ? `The index is some minutes behind a payment. This page looks again every ${span(LIMITS.findAgainMs).replace(/^1 /, '')}, for ${span(LIMITS.findForMs)}.`
          : `This browser asks ${index} which payment came to the address of this request, and checks it like any receipt.`}
      </Small>
    </div>
  );
}
