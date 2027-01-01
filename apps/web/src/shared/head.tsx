import { WatchDemo } from '../film/index.ts';
import { REPOSITORY } from '../ground/links.ts';
import { Button } from '../kit/button.tsx';
import type { FrameProps } from '../kit/frame.tsx';
import { isSimulated, type PageName } from '../pages.ts';
import { SIMULATION } from './simulation.ts';

/** What stands in the head besides the pages: the film, the simulation, and in the menu of a narrow window the source code. A
 *  page of a payment does without all of it, and does not load it. */
export function aroundOf(name: PageName): Pick<FrameProps, 'always' | 'action' | 'more'> {
  // It opens beside a page that may hold what somebody typed. The pages of the simulation are there already.
  const simulation = isSimulated(name) ? null : { ...SIMULATION, away: name !== 'index' };
  return {
    always: <WatchDemo />,
    action: simulation && (
      <Button kind="outline" href={simulation.href} away={simulation.away}>
        {/* With less room the first two words are seen, and all of them are read out. */}
        <span>
          Try it<span> without a wallet</span>
        </span>
      </Button>
    ),
    more: [...(simulation ? [simulation] : []), ...(REPOSITORY === null ? [] : [{ href: REPOSITORY, text: 'Source code', away: true }])],
  };
}
