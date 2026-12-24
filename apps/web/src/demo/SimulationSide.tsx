import type { FocusEvent } from 'react';
import { Button } from '../kit/index.ts';
import type { PageName } from '../pages.ts';
import { useStaged } from './SimulationBand.tsx';
import type { Stage } from './stage.ts';
import { StartOver, Troubles } from './Troubles.tsx';
import { sideOf, type SideView } from './view.ts';
import { Wallet } from './Wallet.tsx';
import { useStage } from './world.ts';

type Actions = Pick<Stage, 'trouble' | 'goOn' | 'example' | 'startOver'> & { answer: (approved: boolean) => void };

interface SideProps {
  view: SideView;
  /** Null before the simulation is there: then nothing can be pressed that would do nothing. */
  actions: Actions | null;
}

/** While the question lies over the lower half of the window: room to scroll what stands here out from under it, and nothing moves for it. */
const CLEAR = "relative after:pointer-events-none after:absolute after:top-full after:h-[28rem] after:w-px after:content-[''] [&_:is(button,input,summary)]:scroll-mb-[50dvh]";
/** A browser takes what the question covers for visible, and leaves it there when the Tab key comes to it. A press must not scroll. */
const comeOut = ({ target }: FocusEvent): void => void (target.matches(':focus-visible') && target.scrollIntoView({ block: 'nearest' }));

export function SideScreen({ view: { wallet, wait, offer, troubles, on }, actions }: SideProps) {
  const does = (act: (a: Actions) => void) => () => void (actions && act(actions));
  return (
    <div className="grid gap-6">
      {offer && (
        <div className="grid gap-3">
          <p className="max-w-text">{offer.failed ?? offer.says}</p>
          <p>
            <Button kind="outline" busy={offer.busy} busyWord="Making it" onPress={does((a) => void a.example())}>
              {offer.press}
            </Button>
          </p>
        </div>
      )}
      <Wallet view={wallet} answer={(approved) => actions?.answer(approved)} />
      {wait && (
        <div className="grid gap-3">
          <p className="max-w-text">{wait.says}</p>
          <p>
            <Button kind="outline" onPress={does((a) => a.goOn())}>
              {wait.press}
            </Button>
          </p>
        </div>
      )}
      <div {...(wallet.at === 'asks' && { className: CLEAR, onFocus: comeOut })}>
        <Troubles troubles={troubles} on={on} trouble={(id, to) => actions?.trouble(id, to)} />
        <StartOver startOver={does((a) => a.startOver())} />
      </div>
    </div>
  );
}

/** What a simulated page shows beside its sheet: the wallet, and the hand on the simulation. */
export function SimulationSide({ page }: { page: PageName }) {
  const stage = useStage();
  return <SideScreen view={sideOf(page, useStaged())} actions={stage && { ...stage, answer: stage.desk.answer }} />;
}
