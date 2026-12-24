import type { PageProps } from '../ground/page.ts';
import { PageFrame } from '../shared/PageFrame.tsx';
import { Adds } from './Adds.tsx';
import { Cheat } from './Cheat.tsx';
import { Developers } from './Developers.tsx';
import { Evidence } from './Evidence.tsx';
import { Hero } from './Hero.tsx';
import type { HeroSnapshot } from './hero.ts';
import { Questions } from './Questions.tsx';
import { Refusals } from './Refusals.tsx';
import type { HeroActions } from './useHero.ts';
import { Visible } from './Visible.tsx';

interface LandingScreenProps extends Pick<PageProps, 'name' | 'band'> {
  hero: HeroSnapshot;
  actions: HeroActions;
}

/** Each part under the hero keeps what somebody does in it to itself: none of them changes another. */
export const LandingScreen = ({ name, band, hero, actions }: LandingScreenProps) => (
  <PageFrame name={name} band={band} bleed>
    <div className="px-frame pt-6 pb-16 min-[60rem]:pt-12 min-[60rem]:pb-24">
      <Hero snapshot={hero} actions={actions} />
    </div>
    <Visible />
    <Adds />
    <Refusals />
    <Cheat />
    <Developers />
    <Evidence />
    <Questions />
  </PageFrame>
);
