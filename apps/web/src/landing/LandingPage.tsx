import type { PageProps } from '../ground/page.ts';
import { LandingScreen } from './LandingScreen.tsx';
import { useCheat } from './useCheat.ts';
import { useRun } from './useRun.ts';

/** The page `/`. It has no world: its two examples make one each in memory, when somebody touches them. */
export function LandingPage({ name, band }: PageProps) {
  return <LandingScreen name={name} band={band} cheat={useCheat()} run={useRun()} />;
}
