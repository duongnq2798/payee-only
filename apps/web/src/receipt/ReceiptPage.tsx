import { createReceiptSession, type ReceiptSession, type ReceiptSnapshot } from '@payeeonly/session';
import { useMemo, useState } from 'react';
import { shortHex, usdt } from '../ground/format.ts';
import type { PageProps } from '../ground/page.ts';
import { useHash, useNow, useSession } from '../ground/session.ts';
import { useWorld, type WorldValue } from '../ground/world.tsx';
import { useSettling } from '../shared/index.ts';
import { forge, untouched, type Original, type Wanted } from './cheat.ts';
import { readPasted } from './pasted.ts';
import { ReceiptScreen } from './ReceiptScreen.tsx';
import { TryToCheat } from './TryToCheat.tsx';

/** The last result of the receipt on the screen: a check that somebody pressed starts from nothing, and its place is kept. */
function useLast(receipt: ReceiptSnapshot | null): ReceiptSnapshot | null {
  const [last, setLast] = useState<ReceiptSnapshot | null>(null);
  if (receipt?.check.at === 'done' && last !== receipt) setLast(receipt);
  const linkOf = (s: ReceiptSnapshot | null): string | null => (s?.link.at === 'ok' ? s.link.receiptLink : null);
  return linkOf(last) === linkOf(receipt) ? last : null;
}

type Tried = { typed: string; problem: string | null; pay: string | null };
const EMPTY: Tried = { typed: '', problem: null, pay: null };

/** What is said about a link that is none of a receipt. */
function triedOf(typed: string, link: string, world: WorldValue): Tried {
  const found = readPasted(link, world);
  return { typed, problem: found.at === 'refused' ? found.text : null, pay: found.at === 'pay' ? found.href : null };
}

/** The field for a link. `refused`: what stood behind the address of the page, and is no receipt. */
function usePaste(world: WorldValue | null, refused: string | null) {
  const [own, setOwn] = useState<Tried | null>(null);
  const opened = useMemo(() => (world && refused !== null ? triedOf(`${window.location.origin}${window.location.pathname}${refused}`, refused, world) : EMPTY), [world, refused]);
  const shown = own ?? opened;
  return {
    ...shown,
    onType: (typed: string) => setOwn({ ...EMPTY, typed }),
    onOpen() {
      if (!world) return;
      const found = readPasted(shown.typed, world);
      if (found.at !== 'receipt') return setOwn(triedOf(shown.typed, shown.typed, world));
      setOwn(null);
      // The field goes, and the focus with it: it starts again where the receipt does.
      document.getElementById('main')?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
      window.location.assign(found.href);
    },
  };
}

function Cheating({ original, world }: { original: Original; world: WorldValue }) {
  const [wanted, setWanted] = useState<Wanted>(() => untouched(original));
  const [shows, setShows] = useState(false);
  const [sent, setSent] = useState<string | null>(null);
  const { deployment, ports } = world;
  const make = (w: Wanted) => forge(original, w, { deployment, origin: ports.page.origin });
  const forged = make(wanted);
  const held = useSession<ReceiptSnapshot, ReceiptSession>(sent === null ? null : () => createReceiptSession({ link: sent, deployment, ports }), sent ?? '');
  const check = (w: Wanted): void => {
    const made = make(w);
    setWanted(w);
    setShows(true);
    if (made.at === 'changed') setSent(made.receiptLink);
  };
  const problem = forged.at === 'problem' ? forged.text : forged.at === 'same' && shows && sent === null ? 'This is the amount of the receipt. Change it first.' : null;
  return (
    <TryToCheat
      original={original}
      wanted={wanted}
      forged={forged}
      problem={shows ? problem : null}
      result={forged.at === 'changed' && forged.receiptLink === sent ? { receipt: held?.snapshot ?? null } : null}
      onType={(typed) => {
        setWanted({ change: 'amount', typed });
        setShows(false);
      }}
      onLeave={() => setShows(forged.at === 'problem')}
      onCheck={() => check(wanted)}
      onPress={check}
    />
  );
}

export function ReceiptPage({ name, band, beside }: PageProps) {
  const world = useWorld();
  const hash = useHash();
  const held = useSession<ReceiptSnapshot, ReceiptSession>(world && hash ? () => createReceiptSession({ link: hash, ...world }) : null, hash ?? '');
  const receipt = held?.snapshot ?? null;
  const link = receipt?.link.at === 'ok' ? receipt.link : null;
  const check = (): void => void held?.session.check();
  const settling = useSettling(check);
  const now = useNow(1000);
  const last = useLast(receipt);
  const refused = hash && receipt?.link.at === 'refused' ? hash : null;
  const paste = usePaste(world, refused);
  return (
    <ReceiptScreen
      name={name}
      band={band}
      beside={beside}
      receipt={receipt}
      paste={hash === '' || refused !== null ? paste : null}
      last={last}
      now={now}
      settling={settling}
      cheat={world && link && <Cheating key={link.receiptLink} original={link} world={world} />}
      onCheck={check}
      onPrint={() => print(link)}
    />
  );
}

/** The browser names the file after the page: with the amount and the transaction, two receipts are not called the same. */
function print(link: Original | null): void {
  const { title } = document;
  if (link) document.title = `${title}, ${usdt(link.terms.amount)} USDT, ${shortHex(link.zcashTxid)}`;
  window.addEventListener('afterprint', () => void (document.title = title), { once: true });
  window.print();
}
