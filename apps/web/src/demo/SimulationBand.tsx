import type { PageName } from '../pages.ts';

/** Bare: package W6 of docs/WEB.md builds it. */
export function SimulationBand({ page }: { page: PageName }) {
  return (
    <p data-page={page} className="sticky top-0 bg-ink px-6 py-2 text-sheet">
      Simulation. No wallet, no money, no network.
    </p>
  );
}
