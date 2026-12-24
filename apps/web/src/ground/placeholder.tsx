import { pageOf, pathOf, type PageName } from '../pages.ts';
import { useWorld } from './world.tsx';

/** Stands in for a page until its package is built: the title, and what is behind its ports once they are there. */
export function Placeholder({ page }: { page: PageName }) {
  const world = useWorld();
  return (
    <main className="p-6">
      <h1>{pageOf(page).title}</h1>
      <p className="min-h-6">{world && (world.ports.simulated ? 'Simulation. No wallet, no money, no network.' : 'The real services.')}</p>
      {/* Whoever shortens an address to /demo ends here. */}
      {page === '404' && (
        <a href={pathOf('demo/new')} className="flex min-h-11 items-center underline">
          Try it without a wallet
        </a>
      )}
    </main>
  );
}
