import type { PageProps } from '../ground/page.ts';
import { LandingScreen } from './LandingScreen.tsx';
import { useHero } from './useHero.ts';

/** The page `/`. It has no world: the example makes one of its own in memory, with the first press. */
export function LandingPage({ name, band }: PageProps) {
  const { snapshot, actions } = useHero();
  return <LandingScreen name={name} band={band} hero={snapshot} actions={actions} />;
}
