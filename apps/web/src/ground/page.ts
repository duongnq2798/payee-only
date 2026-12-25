// What every page of the app takes (docs/WEB.md section 8). The entry of a real page gives only the name.
import type { ReactNode } from 'react';
import type { PageName } from '../pages.ts';

export interface PageProps {
  /** Which document this is: its navigation, its title, simulated or not. */
  name: PageName;
  /** The band of the simulation, over the head. */
  band?: ReactNode;
  /** What a simulated page shows next to the sheet: the simulated wallet and the control panel. */
  beside?: ReactNode;
  /** What a simulated page offers while it is empty: an example, as the first thing to press. */
  offer?: ReactNode;
}
