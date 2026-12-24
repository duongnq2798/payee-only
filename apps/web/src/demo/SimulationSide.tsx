import { useEffect } from 'react';
import { useAnnounce } from '../ground/announce.tsx';
import { Button } from '../kit/index.ts';
import type { PageName } from '../pages.ts';
import { passesOn, typeExample } from './hand.ts';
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

const toPage = passesOn(() => document.getElementById('main'));

export function SideScreen({ view: { wallet, wait, settle, offer, troubles, on }, actions }: SideProps) {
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
        <div ref={toPage} className="grid gap-3">
          <p className="max-w-text">{wait.says}</p>
          <p>
            <Button kind="outline" onPress={does((a) => a.goOn())}>
              {wait.press}
            </Button>
          </p>
        </div>
      )}
      {settle && (
        <div className="grid gap-3">
          <p className="max-w-text">{settle.says}</p>
          <p>
            <Button kind="outline" href={settle.href}>
              {settle.press}
            </Button>
          </p>
        </div>
      )}
      <div>
        <Troubles troubles={troubles} on={on} trouble={(id, to) => actions?.trouble(id, to)} />
        <StartOver startOver={does((a) => a.startOver())} />
      </div>
    </div>
  );
}

/** What a simulated page shows beside its sheet: the wallet, and the hand on the simulation. */
export function SimulationSide({ page }: { page: PageName }) {
  const stage = useStage();
  const staged = useStaged();
  const filled = staged?.filled === true;
  useAnnounce(filled ? 'Seven examples are in the list' : null);
  useEffect(() => {
    // The press that filled the list was on the page before.
    if (!filled) return;
    window.scrollTo(0, 0);
    document.getElementById('main')?.focus({ preventScroll: true });
  }, [filled]);
  const starts = page === 'demo/new' && stage !== null;
  useEffect(() => {
    if (starts) typeExample(stage.getSnapshot().requests > 0);
  }, [starts, stage]);
  return <SideScreen view={sideOf(page, staged)} actions={stage && { ...stage, answer: stage.desk.answer }} />;
}
