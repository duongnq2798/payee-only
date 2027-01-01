import { useRef, useState } from 'react';
import { Button, Folded, Tick } from '../kit/index.ts';
import { passesOn } from './hand.ts';
import type { TroubleId } from './troubles.ts';
import type { SideView } from './view.ts';

interface TroublesProps extends Pick<SideView, 'troubles' | 'on'> {
  trouble: (id: TroubleId, on: boolean) => void;
}

/** The hand of a judge. What is switched on is said beside the title, so that nobody looks for the reason of a refusal. */
export const Troubles = ({ troubles, on, trouble }: TroublesProps) => (
  <div>
    <Folded title="Make something go wrong">
      <ul className="grid gap-2 pb-2">
        {troubles.map((t) => {
          const words = (
            <>
              {t.title}
              <span className="block text-small text-pretty text-ink-2">{t.rule}</span>
            </>
          );
          return (
            <li key={t.id}>
              {t.how === 'press' ? (
                <div className="grid max-w-text justify-items-start gap-3 py-3 pl-8">
                  <p>{words}</p>
                  <Button kind="outline" off={t.off} onPress={() => trouble(t.id, true)}>
                    Pay a part
                  </Button>
                </div>
              ) : (
                <Tick checked={t.on} onChange={(to) => trouble(t.id, to)}>
                  {words}
                </Tick>
              )}
            </li>
          );
        })}
      </ul>
    </Folded>
    {on.length > 0 && <p className="text-small">Switched on: {on.join(', ')}.</p>}
  </div>
);

/** Asked once: what the simulation has made is gone after it. */
export function StartOver({ startOver }: { startOver: () => void }) {
  const [asked, setAsked] = useState(false);
  const place = useRef<HTMLDivElement>(null);
  const passes = passesOn(() => place.current?.querySelector<HTMLElement>('p[tabindex], button'));
  return (
    <div ref={place}>
      {asked ? (
        <div key="asked" ref={passes} className="grid gap-3 pt-3">
          <p tabIndex={-1} className="max-w-text">
            Every request, payment and receipt of this simulation is removed from this browser. Nothing else is touched.
          </p>
          <p className="flex flex-wrap gap-3">
            <Button onPress={startOver}>Start over</Button>
            <Button kind="outline" onPress={() => setAsked(false)}>
              Keep everything
            </Button>
          </p>
        </div>
      ) : (
        <p key="first" ref={passes}>
          <Button kind="text" onPress={() => setAsked(true)}>
            Start over
          </Button>
        </p>
      )}
    </div>
  );
}
