// Every state of /new and /requests, for /_states#payee/<name>. The snapshots are made by the sessions (stages.ts).
import type { ReactElement } from 'react';
import { SimulationBand } from '../demo/SimulationBand.tsx';
import type { PageName } from '../pages.ts';
import { staged, type State } from '../shared/staged.tsx';
import { NewScreen } from './NewScreen.tsx';
import { RequestsScreen } from './RequestsScreen.tsx';
import type { NewSnapshot } from './new.ts';
import { NEW, REQUESTS, type RequestsStage } from './stages.ts';

const nothing = (): void => {};
const nameOf = (page: 'new' | 'requests', simulated: boolean): { name: PageName; band?: ReactElement } => {
  const name = simulated ? (`demo/${page}` as const) : page;
  return { name, ...(simulated && { band: <SimulationBand page={name} /> }) };
};

export const newScreen = (snapshot: NewSnapshot): ReactElement => (
  <NewScreen {...nameOf('new', snapshot.simulated)} snapshot={snapshot} early={0} starts={0} actions={{ type: nothing, leave: nothing, expireIn: nothing, fix: nothing, another: nothing }} />
);
export const requestsScreen = ({ simulated, ...shown }: RequestsStage): ReactElement => (
  <RequestsScreen {...nameOf('requests', simulated)} {...shown} actions={{ choose: nothing, check: () => Promise.resolve(), find: nothing, add: () => null, remove: () => false, download: nothing }} />
);

export const STATES: State[] = [...Object.entries(NEW).map(([name, make]) => staged(name, make, newScreen)), ...Object.entries(REQUESTS).map(([name, make]) => staged(name, make, requestsScreen))];
