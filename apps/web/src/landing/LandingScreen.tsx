import type { PageProps } from '../ground/page.ts';
// Before the frame: in another order the build cuts the script of this page in two, and it weighs more.
import { aroundOf } from '../shared/head.tsx';
import { PageFrame } from '../shared/PageFrame.tsx';
import { Adds } from './Adds.tsx';
import type { CheatSnapshot } from './cheat.ts';
import { Close } from './Close.tsx';
import { Developers } from './Developers.tsx';
import { Evidence } from './Evidence.tsx';
import { Example } from './Example.tsx';
import { Hero } from './Hero.tsx';
import { Kept, Written } from '../shared/Kept.tsx';
import { Questions } from './Questions.tsx';
import { Refusals } from './Refusals.tsx';
import type { RunSnapshot } from './run.ts';
import type { CheatActions } from './useCheat.ts';
import type { RunActions } from './useRun.ts';
import { Visible } from './Visible.tsx';

interface LandingScreenProps extends Pick<PageProps, 'name' | 'band'> {
  cheat: { snapshot: CheatSnapshot; actions: CheatActions };
  run: { snapshot: RunSnapshot; actions: RunActions };
}

/** Each part keeps what somebody does in it to itself: none of them changes another. */
export const LandingScreen = ({ name, band, cheat, run }: LandingScreenProps) => (
  <PageFrame
    name={name}
    band={band}
    bleed
    {...aroundOf(name)}
  >
    <Hero {...cheat} />
    <Example {...run} />
    {/* The condition stands here in full: the build reads it, and leaves out what the browser does not need. */}
    {import.meta.env.SSR || import.meta.env.DEV ? (
      <Written id="visible">
        <Visible />
        <Adds />
      </Written>
    ) : (
      <Kept id="visible" />
    )}
    <Refusals />
    {import.meta.env.SSR || import.meta.env.DEV ? (
      <Written id="rest">
        <Developers />
        <Evidence />
        <Questions />
        <Close />
      </Written>
    ) : (
      <Kept id="rest" />
    )}
  </PageFrame>
);
