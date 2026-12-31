import { createBook, readPayLink, type Book, type BookSnapshot } from '@payeeonly/session';
import { useEffect, useState } from 'react';
import type { Hex } from 'viem';
import { useAnnounce } from '../ground/announce.tsx';
import type { PageProps } from '../ground/page.ts';
import { useNow, useSession } from '../ground/session.ts';
import { useWorld } from '../ground/world.tsx';
import { useSettling } from '../shared/index.ts';
import { RequestsScreen } from './RequestsScreen.tsx';
import { fileName, save } from './file.ts';
import { listOf, wordOf, type Entry } from './requests.ts';
import { saidBy } from './FindReceipt.tsx';
import { useFinding, type LoadFinder } from './useFinding.ts';

/** Reads out the word of the open request when it changes, and not when another request is opened. */
function useNews(open: Entry | null): void {
  const now = { id: open?.invoiceId ?? null, word: (open && wordOf(open)?.word) ?? null };
  const [first, setFirst] = useState(now);
  if (first.id !== now.id || (first.word === null && now.word !== null)) setFirst(now);
  useAnnounce(first.id === now.id && first.word !== now.word ? now.word : null);
}

export function RequestsPage({ finder, ...props }: PageProps & { finder: LoadFinder }) {
  const world = useWorld();
  const now = useNow(15_000);
  const book = useSession<BookSnapshot, Book>(world && (() => createBook(world)), 'book');
  const settling = useSettling(() => void book?.session.refresh());
  const [chosen, setChosen] = useState<Hex | null>(null);
  const view = listOf(book?.snapshot ?? null, chosen);
  const open = view.at === 'list' ? view.open : null;
  const { finding, look } = useFinding(world, finder, open?.invoiceId ?? null);
  useAnnounce(finding?.find.at === 'found' ? `Receipt found. ${saidBy(finding.find)}` : finding?.find.at === 'none' ? finding.find.note.text : null);
  // What was open once stays open: money that arrives for another request does not take the sheet away.
  useEffect(() => {
    if (open) setChosen(open.invoiceId);
  }, [open?.invoiceId]);
  useNews(open);

  return (
    <RequestsScreen
      {...props}
      book={book?.snapshot ?? null}
      now={now}
      chosen={chosen}
      settling={settling}
      finding={finding}
      actions={{
        choose: setChosen,
        check: async () => book?.session.refresh(),
        find: look,
        add(text) {
          if (!book || !world) return null;
          const note = book.session.addLink(text);
          const link = readPayLink(text.trim(), world.deployment, world.ports.page.origin);
          if (note === null && link.at === 'ok') setChosen(link.invoiceId);
          return note;
        },
        remove: (id) => book?.session.remove(id) ?? false,
        download: () => book && world && save(book.session.csv(), fileName(world.ports.clock.now(), world.ports.simulated)),
      }}
    />
  );
}
