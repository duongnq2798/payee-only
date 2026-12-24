import { useSyncExternalStore } from 'react';
import { useWorld } from '../ground/world.tsx';
import type { PageName } from '../pages.ts';
import type { Question } from './desk.ts';
import { useDesk } from './world.ts';

const nothing = (): (() => void) => () => {};
const words = (q: Question): string => (q.ask === 'connect' ? 'This page wants to connect.' : q.ask === 'pay' ? `Send ${q.amount} ZEC to ${q.to}?` : 'Settle on BNB Chain?');

/** Bare: package W6 of docs/WEB.md builds it. The wallet that asks, and the time that runs after a payment. */
export function SimulationSide({ page }: { page: PageName }) {
  const desk = useDesk();
  const control = useWorld()?.control;
  const question = useSyncExternalStore(desk?.subscribe ?? nothing, () => desk?.question() ?? null, () => null);
  const approve = (): void => {
    const paid = question?.ask === 'pay';
    desk?.answer(true);
    // Nine minutes of the simulated time in nine seconds: 15 seconds of it every quarter of a second.
    for (let i = 1; paid && i <= 36; i++) setTimeout(() => control?.advance(15_000), i * 250);
  };
  return (
    <aside data-page={page} aria-label="Simulated wallet" className="border border-dashed border-ink p-4">
      <h2>Simulated wallet</h2>
      <p>{question ? words(question) : 'Nothing to approve.'}</p>
      {question && (
        <p className="flex gap-4">
          <button type="button" onClick={approve}>
            Approve
          </button>
          <button type="button" onClick={() => desk?.answer(false)}>
            Decline
          </button>
        </p>
      )}
    </aside>
  );
}
