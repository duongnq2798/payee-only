import type { ReactNode } from 'react';
import { REPOSITORY, ROUTE_STATUS_PAGE, navigationOf } from '../ground/links.ts';
import type { PageProps } from '../ground/page.ts';
import { Button } from '../kit/button.tsx';
import { Frame, type FootItem } from '../kit/frame.tsx';
import { pageOf, pathOf, type PageName } from '../pages.ts';
import { SIMULATION, WAYS_IN } from './simulation.ts';

/** Bills of Exchange Act 1882, section 81A (docs/SPEC.md section 16). */
const NAME = 'Two strokes across a cheque with the words "account payee" mean that it is paid to the named payee and to nobody else.';

const footOf = (page: PageName): FootItem[] => [
  { href: pathOf('terms'), text: 'Terms of use' },
  { href: ROUTE_STATUS_PAGE, text: 'Status page of the route', away: true },
  ...(pageOf(page).simulated ? [] : [SIMULATION]),
  ...(REPOSITORY === null ? [] : [{ href: REPOSITORY, text: 'Source code', away: true }]),
];

interface PageFrameProps extends Pick<PageProps, 'name' | 'band'> {
  /** The sections of the page reach the edges of the window and set their own margins. */
  bleed?: boolean;
  children: ReactNode;
}

/** What stands around every page, from its name. */
export const PageFrame = ({ name, band, bleed, children }: PageFrameProps) => (
  <Frame
    home={pathOf('index')}
    navigation={navigationOf(name)}
    action={name === 'index' && <Button kind="outline" href={WAYS_IN[0].href}>{WAYS_IN[0].text}</Button>}
    band={band}
    foot={footOf(name)}
    // The landing page ends with this sentence, under the strokes themselves.
    note={name !== 'index' && NAME}
    bleed={bleed}
  >
    {children}
  </Frame>
);
