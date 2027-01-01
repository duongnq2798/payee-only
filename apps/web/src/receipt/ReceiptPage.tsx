import { createReceiptSession, type ReceiptSession, type ReceiptSnapshot } from '@payeeonly/session';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { shortHex, usdt } from '../ground/format.ts';
import type { PageProps } from '../ground/page.ts';
import { useHash, useNow, useSession } from '../ground/session.ts';
import { useWorld, type WorldValue } from '../ground/world.tsx';
import { useSettling } from '../shared/index.ts';
import { overheard, useBlock, type Heard, type LoadProof } from './block.ts';
import { forge, untouched, type Original, type Wanted } from './cheat.ts';
import type { PasteSheetProps } from './PasteSheet.tsx';
import { readPasted, type Pasted } from './pasted.ts';
import { ReceiptScreen, type ReceiptScreenProps } from './ReceiptScreen.tsx';
import { toVerdict } from './ReceiptSheet.tsx';
import { TryToCheat } from './TryToCheat.tsx';

/** The last result of the receipt on the screen: a check that somebody pressed starts from nothing, and its place is kept. */
function useLast(receipt: ReceiptSnapshot | null): ReceiptSnapshot | null {
  const [last, setLast] = useState<ReceiptSnapshot | null>(null);
  if (receipt?.check.at === 'done' && last !== receipt) setLast(receipt);
  const linkOf = (s: ReceiptSnapshot | null): string | null => (s?.link.at === 'ok' ? (s.link.proofLink ?? s.link.receiptLink) : null);
  return linkOf(last) === linkOf(receipt) ? last : null;
}

type Tried = Pick<PasteSheetProps, 'typed' | 'problem' | 'other'>;
const EMPTY: Tried = { typed: '', problem: null, other: null };

/** What is said about a link that this page does not check. */
const triedOf = (typed: string, found: Pasted): Tried => ({
  typed,
  problem: found.at === 'refused' ? found.text : null,
  other: found.at === 'refused' ? null : { is: found.at === 'pay' ? 'pay' : 'simulated', href: found.href },
});

/** The field for a link. `refused`: what stood behind the address of the page, and is not checked here. */
function usePaste(world: WorldValue | null, refused: { hash: string; found: Pasted } | null) {
  const [own, setOwn] = useState<Tried | null>(null);
  const opened = refused ? triedOf(`${window.location.origin}${window.location.pathname}${refused.hash}`, refused.found) : EMPTY;
  const shown = own ?? opened;
  return {
    ...shown,
    onType: (typed: string) => setOwn({ ...EMPTY, typed }),
    onOpen() {
      if (!world) return;
      const found = readPasted(shown.typed, world);
      if (found.at !== 'receipt') return setOwn(triedOf(shown.typed, found));
      setOwn(null);
      window.location.assign(found.href);
    },
  };
}

/** A receipt that opens in place of the field, by a link or by the example: the page starts with its verdict. */
function useOpening(pasting: boolean): void {
  const was = useRef(pasting);
  useLayoutEffect(() => {
    if (was.current && !pasting) toVerdict();
    was.current = pasting;
  }, [pasting]);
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

export function ReceiptPage({ name, band, beside, offer, loadProof }: Omit<PageProps, 'beside'> & Partial<Pick<ReceiptScreenProps, 'beside'>> & { loadProof?: LoadProof }) {
  const world = useWorld();
  const hash = useHash();
  const refused = useMemo(() => {
    if (!world || !hash) return null;
    const found = readPasted(hash, world);
    return found.at === 'receipt' && (world.ports.simulated || !found.simulated) ? null : { hash, found };
  }, [world, hash]);
  const heard = useRef<Heard>(new Map());
  const held = useSession<ReceiptSnapshot, ReceiptSession>(world && hash && !refused ? () => createReceiptSession({ link: hash, ...overheard(world, heard.current) }) : null, hash ?? '');
  const receipt = held?.snapshot ?? null;
  const block = useBlock(receipt, heard.current, loadProof);
  const link = receipt?.link.at === 'ok' ? receipt.link : null;
  const check = (): void => void held?.session.check();
  const settling = useSettling(check);
  const now = useNow(1000);
  const last = useLast(receipt);
  const paste = usePaste(world, refused);
  const pasting = hash === '' || refused !== null;
  useOpening(pasting);
  return (
    <ReceiptScreen
      name={name}
      band={band}
      beside={beside}
      offer={offer}
      receipt={receipt}
      paste={pasting ? paste : null}
      last={last}
      now={now}
      settling={settling}
      block={block}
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
