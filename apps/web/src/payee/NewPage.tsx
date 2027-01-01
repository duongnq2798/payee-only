import { createBook, createRequest, type Book } from '@payeeonly/session';
import { useEffect, useRef, useState } from 'react';
import type { Hex } from 'viem';
import { useAnnounce } from '../ground/announce.tsx';
import { DEPLOYED } from '../ground/deployment.ts';
import type { PageProps } from '../ground/page.ts';
import { useNow } from '../ground/session.ts';
import { useWorld, type WorldValue } from '../ground/world.tsx';
import { isSimulated } from '../pages.ts';
import { NewScreen } from './NewScreen.tsx';
import { DEFAULT_DAYS, FIELDS, draftOf, inDays, look, momentOf, tidy, type FieldName, type NewSnapshot, type NewStep, type Typed } from './new.ts';

interface Form {
  typed: Typed;
  said: readonly FieldName[];
  lastPayee: string | null;
  step: NewStep;
  /** Taken once for each request, so that the address on the screen is the one that gets fixed. Null: nothing has started. */
  salt: Hex | null;
}

const FORM: NewStep = { at: 'form', refused: null };
const BLANK: Form = { typed: { amount: '', reference: '', payee: '', expiry: '' }, said: [], lastPayee: null, step: FORM, salt: null };

/** An empty form for the next request. The wallet is that of the newest one in this browser. */
function startOf({ ports }: WorldValue, book: Book): Form {
  const newest = book.getSnapshot().entries.toSorted((a, b) => b.createdAt - a.createdAt)[0];
  const lastPayee = newest?.terms.payee ?? null;
  return { ...BLANK, typed: { ...BLANK.typed, payee: lastPayee ?? '', expiry: inDays(DEFAULT_DAYS, ports.clock.now()) }, lastPayee, salt: ports.salt() };
}

export function NewPage(props: PageProps) {
  const world = useWorld();
  const now = useNow(15_000);
  const [form, setForm] = useState(BLANK);
  const [early, setEarly] = useState(0);
  const [starts, setStarts] = useState(0);
  const attempt = useRef(0);
  useEffect(() => {
    if (!world) return;
    // What somebody typed before the script ran stays.
    setForm(({ typed }) => {
      const first = startOf(world, createBook(world));
      return { ...first, typed: { ...typed, payee: typed.payee || first.typed.payee, expiry: first.typed.expiry } };
    });
  }, [world]);

  const simulated = isSimulated(props.name);
  const { typed, salt } = form;
  const seen = world && salt !== null ? look(typed, { now: now ?? world.ports.clock.now(), salt, deployment: world.deployment, simulated, origin: world.ports.page.origin }) : { check: null, address: null };
  const expiry = momentOf(typed.expiry);
  const snapshot: NewSnapshot = {
    simulated,
    deployed: DEPLOYED !== null,
    typed,
    said: form.said,
    lastPayee: form.lastPayee,
    ...seen,
    ahead: salt === null || Number.isNaN(expiry) ? null : -new Date(expiry).getTimezoneOffset() * 60_000,
    step: form.step,
  };
  useAnnounce(form.step.at === 'created' ? 'Terms fixed' : null);

  /** A change ends a check that is under way: what it would make are no longer the terms on the screen. */
  const change = (next: Partial<Typed>): void => {
    attempt.current++;
    setForm((f) => ({ ...f, typed: { ...f.typed, ...next }, step: FORM }));
  };
  const tooEarly = (): void => {
    setForm((f) => ({ ...f, said: FIELDS, step: FORM }));
    setEarly((n) => n + 1);
  };

  async function fix(): Promise<void> {
    if (!world || salt === null) return;
    if (!seen.check?.terms) return tooEarly();
    const mine = ++attempt.current;
    const holds = (): boolean => attempt.current === mine;
    setForm((f) => ({ ...f, step: { at: 'checking' } }));
    const book = createBook(world);
    const made = await createRequest(draftOf(typed), {
      deployment: world.deployment,
      ports: { ...world.ports, salt: () => salt },
      book: { add: (facts) => holds() && book.add(facts) },
    });
    if (!holds()) return;
    if ('problems' in made) return tooEarly();
    setForm((f) => ({ ...f, step: 'refused' in made ? { at: 'form', refused: made.refused } : { at: 'created', ...made } }));
  }

  return (
    <NewScreen
      {...props}
      snapshot={snapshot}
      early={early}
      starts={starts}
      actions={{
        type: (field, value) => change({ [field]: value }),
        // Nobody is told that a field is empty who only passed through it: the place of the address says what is missing.
        leave: (field) =>
          setForm((f) => (f.typed[field] === '' || !seen.check ? f : { ...f, typed: tidy(f.typed, field, simulated, seen.check), said: f.said.includes(field) ? f.said : [...f.said, field] })),
        expireIn: (days) => world && change({ expiry: inDays(days, world.ports.clock.now()) }),
        fix: () => void fix(),
        another() {
          if (!world) return;
          setForm(startOf(world, createBook(world)));
          setStarts((n) => n + 1);
        },
      }}
    />
  );
}
