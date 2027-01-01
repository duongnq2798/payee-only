import { useEffect, useRef } from 'react';
import { useAnnounce } from '../ground/announce.tsx';
import { Address, Button, Facts } from '../kit/index.ts';
import type { WalletView } from './view.ts';

const TITLE = 'Simulated wallet';
/** Between the question and what comes out from under it. */
const GAP = 16;

/**
 * A wallet is a window of its own: whoever goes by keyboard is in it as soon as it asks, and back at the same place after
 * the answer. A person with a mouse loses no place.
 */
function useWindow(asks: boolean) {
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!asks) return;
    const before = document.activeElement;
    if (!(before instanceof HTMLElement) || !before.matches(':focus-visible')) return;
    place.current?.focus({ preventScroll: true });
    return () => {
      const here = document.activeElement;
      if (before.isConnected && (here === document.body || place.current?.contains(here))) before.focus({ preventScroll: true });
    };
  }, [asks]);
  useEffect(() => {
    const card = place.current;
    if (!asks || !card) return;
    // The last line of the page has room to come out from under the question.
    document.body.style.paddingBlockEnd = `${card.offsetHeight + GAP}px`;
    /** A browser takes what the question covers for visible, and leaves it there when the Tab key comes to it. */
    const comeOut = ({ target }: FocusEvent): void => {
      if (!(target instanceof Element) || card.contains(target) || !target.matches(':focus-visible')) return;
      const [it, over] = [target.getBoundingClientRect(), card.getBoundingClientRect()];
      // While the question still comes up, its place is already where it will stand.
      const top = card.parentElement?.getBoundingClientRect().top ?? over.top;
      if (it.right > over.left && it.left < over.right && it.bottom + GAP > top) window.scrollBy(0, it.bottom + GAP - top);
    };
    document.addEventListener('focusin', comeOut);
    return () => {
      document.removeEventListener('focusin', comeOut);
      document.body.style.paddingBlockEnd = '';
    };
  }, [asks]);
  return place;
}

/** Dark on ivory, as the band over the page: what is ivory belongs to the simulation and not to the page. */
const Title = () => <p className="simulated-name">{TITLE}</p>;

/**
 * The place of the question: in the window, wherever the page stands, because a sheet can be longer than the window. In a
 * narrow one it takes at most the lower half. In a wide one it lies over the column that is not the sheet, and on a receipt
 * over the first column of the sheet, so that the six checks beside it stay in sight.
 */
const PLACE = 'pointer-events-none fixed inset-x-0 bottom-0 z-(--layer-over) min-[60rem]:bottom-4 min-[60rem]:px-frame';
const CARD = 'pointer-events-auto grid max-h-[50dvh] gap-3 overflow-y-auto border-t border-dashed border-ink bg-ground px-frame pt-4 [@media(max-height:30rem)]:max-h-[calc(100dvh-7rem)] min-[60rem]:rounded-plane min-[60rem]:border min-[60rem]:px-6';
const HALF = 'min-[60rem]:max-h-[80dvh] min-[60rem]:max-w-[calc(50%-1.5rem)]';
const SLIM = 'min-[60rem]:max-w-[27rem]';
const RISES = 'transition-transform duration-240 starting:translate-y-[calc(100%+1rem)]';

export function Wallet({ view, answer }: { view: WalletView; answer: (approved: boolean) => void }) {
  const asks = view.at === 'asks';
  const place = useWindow(asks);
  useAnnounce(asks ? `${TITLE}. ${view.asks}` : null);
  return (
    <section aria-label={TITLE}>
      {/* While it asks, the question is the wallet. The place of this card is kept, so that nothing moves. */}
      <div className={`rounded-plane border border-dashed border-ink-2 p-4 ${asks ? 'invisible' : ''}`}>
        <Title />
        <p className="pt-2">{view.says}</p>
      </div>
      {asks && (
        <div className={PLACE}>
          <div ref={place} tabIndex={-1} className={`simulated ${CARD} ${view.slim ? SLIM : HALF} ${RISES}`}>
            <div>
              <Title />
              <h2 className="pt-2 text-title">{view.asks}</h2>
            </div>
            {/* The name over the value: an address then breaks into the same rows as on the sheet. */}
            {view.facts.length > 0 && (
              <dl className="grid gap-2 border-y border-line py-3">
                {view.facts.map(({ name, value, address, lines }) => (
                  <div key={name}>
                    <dt className="text-small text-ink-2">{name}</dt>
                    <dd className={lines ? 'whitespace-pre-line [overflow-wrap:anywhere]' : 'text-lead'}>{address ? <Address address={value} whole /> : value}</dd>
                  </div>
                ))}
              </dl>
            )}
            <Facts as="line" facts={view.also} />
            <p className="text-small">{view.note}</p>
            {/* The facts scroll and the two answers stay. In a window as low as at 400 % the answers would leave no room for the facts. */}
            <p className="sticky bottom-0 [@media(max-height:30rem)]:static grid grid-cols-2 gap-3 bg-ground pb-3 min-[60rem]:pb-4">
              <Button onPress={() => answer(true)}>Approve</Button>
              <Button kind="outline" onPress={() => answer(false)}>
                Decline
              </Button>
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
