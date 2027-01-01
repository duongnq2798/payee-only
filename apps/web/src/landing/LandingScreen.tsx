import { useEffect } from 'react';
import type { PageProps } from '../ground/page.ts';
// Before the frame: in another order the build cuts the script of this page in two, and it weighs more.
import { aroundOf } from '../shared/head.tsx';
import { PageFrame } from '../shared/PageFrame.tsx';
import { Cent } from './Cent.tsx';
import type { CheatSnapshot } from './cheat.ts';
import { Close } from './Close.tsx';
import { Developers } from './Developers.tsx';
import { Evidence } from './Evidence.tsx';
import { Example } from './Example.tsx';
import { HeadOver } from './HeadOver.tsx';
import { Hero } from './Hero.tsx';
import { Kept, Written } from '../shared/Kept.tsx';
import { onceSeen } from './once.ts';
import { Questions } from './Questions.tsx';
import type { RunSnapshot } from './run.ts';
import type { CheatActions } from './useCheat.ts';
import type { RunActions } from './useRun.ts';
import { Visible } from './Visible.tsx';

interface LandingScreenProps extends Pick<PageProps, 'name' | 'band'> {
  cheat: { snapshot: CheatSnapshot; actions: CheatActions };
  run: { snapshot: RunSnapshot; actions: RunActions };
}

/** Each part keeps what somebody does in it to itself: none of them changes another. */
export function LandingScreen({ name, band, cheat, run }: LandingScreenProps) {
  useEffect(onceSeen, []);
  return (
    <PageFrame
      name={name}
      band={band}
      bleed
      {...aroundOf(name)}
    >
      <Hero />
      {/* The condition stands here in full: the build reads it, and leaves out what the browser does not need. */}
      {import.meta.env.SSR || import.meta.env.DEV ? (
        <Written id="visible">
          <Visible />
        </Written>
      ) : (
        <Kept id="visible" />
      )}
      {/* What everybody can read. The ground says it, from here to the close, which brings the dark back. */}
      <div data-ground="clear" className="clear">
        <Cent {...cheat} />
        <Example {...run} />
        {import.meta.env.SSR || import.meta.env.DEV ? (
          <Written id="rest">
            <Evidence />
            <Developers />
            <Questions />
            <HeadOver />
          </Written>
        ) : (
          <Kept id="rest" />
        )}
      </div>
      {import.meta.env.SSR || import.meta.env.DEV ? (
        <Written id="close">
          <Close />
        </Written>
      ) : (
        <Kept id="close" />
      )}
    </PageFrame>
  );
}
