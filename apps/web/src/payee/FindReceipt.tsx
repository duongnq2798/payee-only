import { LIMITS, type FindView } from '@payeeonly/session';
import { useEffect, useRef } from 'react';
import { copyText } from '../ground/copy.ts';
import { span } from '../ground/format.ts';
import { Button, Copy, Link, Notice } from '../kit/index.ts';

const Small = ({ children }: { children: string }) => <p className="max-w-text text-small text-ink-2">{children}</p>;

/** What the receipt says. Nothing about money that waits: the sheet around it says that, and goes on saying what is so after the settle. */
export const saidBy = ({ code, label }: Extract<FindView, { at: 'found' }>): string => (code === 'AWAITING_SETTLEMENT' ? '' : `${label}.`);

/** For a request that has got money: whoever is paid need not wait for the payer to send the receipt. */
export function FindReceipt(props: { find: FindView; simulated: boolean; look: () => void }) {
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

function Found({ find, simulated, look }: Parameters<typeof FindReceipt>[0]) {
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
        word={find.note.code === 'FIND_UNREAD' ? 'Could not check' : 'Not found'}
        action={
          <Button kind="outline" onPress={look}>
            Look again
          </Button>
        }
      >
        {find.note.text}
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
