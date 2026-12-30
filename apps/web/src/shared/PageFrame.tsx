import type { ReactNode } from 'react';
import { navigationOf } from '../ground/links.ts';
import type { PageProps } from '../ground/page.ts';
import { Frame, type FrameProps } from '../kit/frame.tsx';
import { pathOf } from '../pages.ts';
import { Foot } from './Foot.tsx';
import { Kept, Written } from './Kept.tsx';

interface PageFrameProps extends Pick<PageProps, 'name' | 'band'>, Pick<FrameProps, 'always' | 'action' | 'more'> {
  /** The sections of the page reach the edges of the window and set their own margins. */
  bleed?: boolean;
  children: ReactNode;
}

/** What stands around every page, from its name. */
export const PageFrame = ({ name, ...frame }: PageFrameProps) => (
  <Frame
    home={pathOf('index')}
    navigation={navigationOf(name)}
    // The condition stands here in full: the build reads it, and leaves out what the browser does not need.
    foot={
      import.meta.env.SSR || import.meta.env.DEV ? (
        <Written id="foot">
          <Foot page={name} />
        </Written>
      ) : (
        <Kept id="foot" />
      )
    }
    {...frame}
  />
);
