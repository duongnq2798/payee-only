// The views for another wallet come after the first load: most payers never open them, and the page with Noir Wallet should
// not wait for them. They are asked for as soon as the way is open, so that a press finds them there.
import { otherWay, type PaySnapshot } from '@payeeonly/session';
import { useEffect, useState } from 'react';

/** They, and the part of a paid request; `null` while they are on their way, or `failed`. */
export type OtherParts = Pick<typeof import('./OtherWallet.tsx'), 'OtherAsks' | 'OtherOpen' | 'OtherSaid' | 'Arrived'> | 'failed' | null;

export function useOtherParts(snapshot: PaySnapshot | null): OtherParts {
  const [parts, setParts] = useState<OtherParts>(null);
  const isWanted = snapshot !== null && (snapshot.other.at !== 'closed' || otherWay(snapshot).possible || (snapshot.chain.at === 'blocked' && snapshot.chain.why.code === 'ALREADY_PAID'));
  useEffect(() => {
    if (!isWanted) return;
    import('./OtherWallet.tsx').then(setParts, () => setParts('failed'));
  }, [isWanted]);
  return parts;
}
