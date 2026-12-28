import type { ReceiptSnapshot, Session } from '@payeeonly/session';
import type { PageProps } from '../ground/page.ts';
import { useNow, useSession } from '../ground/session.ts';
import { useWorld } from '../ground/world.tsx';
import { PAYMENTS } from '../landing/facts.ts';
import { LiveScreen } from './LiveScreen.tsx';
import { FIRST, createPulse, type Pulse } from './pulse.ts';
import { createReceipts } from './receipts.ts';

const LINKS = PAYMENTS.map((p) => p.receipt);
const NONE = LINKS.map(() => null);
type Receipts = ReadonlyArray<ReceiptSnapshot | null>;

export function LivePage({ name }: Pick<PageProps, 'name'>) {
  const world = useWorld();
  const pulse = useSession<Pulse, Session<Pulse>>(world && (() => createPulse(world)), 'pulse');
  const receipts = useSession<Receipts, Session<Receipts>>(world && (() => createReceipts({ links: LINKS, ...world })), 'receipts');
  return <LiveScreen name={name} pulse={pulse?.snapshot ?? FIRST} receipts={receipts?.snapshot ?? NONE} now={useNow(1000)} />;
}
