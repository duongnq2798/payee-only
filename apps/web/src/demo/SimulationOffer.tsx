import { Button } from '../kit/index.ts';
import type { PageName } from '../pages.ts';
import { useStaged } from './SimulationBand.tsx';
import { offerOf, type Offer } from './view.ts';
import { useStage } from './world.ts';

/** `at`: the place that it has from the first moment on, also while nothing can be pressed yet. */
export const OfferScreen = ({ offer: { says, press, busy, failed }, off, example }: { offer: Offer; off: boolean; example: () => void }) => (
  <div className={`grid justify-items-start gap-3 ${off ? 'invisible' : ''}`}>
    <Button kind="gold" busy={busy} busyWord="Making it" onPress={example}>
      {press}
    </Button>
    <p className={failed ? 'max-w-text' : 'max-w-text text-small text-ink-2'}>{failed ?? says}</p>
  </div>
);

/** What a simulated page without a request or a receipt offers first: an example, made in one press. */
export function SimulationOffer({ page }: { page: PageName }) {
  const stage = useStage();
  const staged = useStaged();
  return <OfferScreen offer={offerOf(page, staged)} off={stage === null || staged === null} example={() => void stage?.example()} />;
}
