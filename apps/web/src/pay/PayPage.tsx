import { createPaySession, type PaySnapshot } from '@payeeonly/session';
import { useEffect, useState } from 'react';
import type { PageProps } from '../ground/page.ts';
import { useNow, useSession } from '../ground/session.ts';
import { useWorld } from '../ground/world.tsx';
import { useFinding, type LoadFinder } from '../shared/useFinding.ts';
import { useOtherParts } from './otherParts.ts';
import { PayScreen } from './PayScreen.tsx';
import { useSlip } from './slip.ts';
import type { Browser } from './view.ts';

/** Noir Wallet is an extension of Chrome, and Chrome says of itself whether it runs on a phone. */
function thisBrowser(): Browser {
  const { userAgentData } = navigator as Navigator & { userAgentData?: { mobile: boolean } };
  const phone = userAgentData?.mobile ?? matchMedia('(pointer: coarse)').matches;
  return { wallet: userAgentData !== undefined && !userAgentData.mobile, share: phone && typeof navigator.share === 'function' };
}

/** The link this document was opened with. Another one loads the document anew: the wallet may still have the request of this one. */
function useOpenedLink(): string | null {
  const [link, setLink] = useState<string | null>(null);
  useEffect(() => {
    setLink(window.location.hash);
    const again = (): void => window.location.reload();
    window.addEventListener('hashchange', again);
    return () => window.removeEventListener('hashchange', again);
  }, []);
  return link;
}

/** Only this page can still hear the answer of the wallet, or holds what the payer said, so the browser asks before it is left. */
const mayNotLeave = (s: PaySnapshot | undefined): boolean => s !== undefined && (s.pay.at === 'preparing' || s.walletBusy || (s.other.at === 'open' && s.other.unsaved));
function useStay(stay: boolean): void {
  useEffect(() => {
    if (!stay) return;
    const ask = (e: BeforeUnloadEvent): void => e.preventDefault();
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [stay]);
}

export function PayPage({ finder, ...props }: PageProps & { finder: LoadFinder }) {
  const world = useWorld();
  const link = useOpenedLink();
  const held = useSession(world && link !== null ? () => createPaySession({ link, deployment: world.deployment, ports: world.ports }) : null, 'pay');
  const control = world?.control;
  const slip = useSlip(held?.session ?? null, held?.snapshot ?? null, control ? () => control.payElsewhere() : undefined);
  const parts = useOtherParts(held?.snapshot ?? null);
  const request = held?.snapshot.link.at === 'ok' ? held.snapshot.link : null;
  const { finding, look } = useFinding(world, finder, request?.invoiceId ?? null, true);
  const at = held?.snapshot.pay.at;
  // Only at the wallet and after it does a clock on this page run.
  const now = useNow(at === 'wallet' || at === 'unclear' ? 1000 : 60_000);
  useStay(mayNotLeave(held?.snapshot));
  return <PayScreen {...props} held={held && { ...held, ...slip, browser: thisBrowser(), parts, find: finding?.find ?? { at: 'idle' }, look: () => request && look(request) }} now={now} />;
}
