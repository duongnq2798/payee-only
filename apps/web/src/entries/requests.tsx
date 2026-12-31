import { realWorld } from '../ground/real.ts';
import { start } from '../ground/start.tsx';
import { World } from '../ground/world.tsx';
import { RequestsPage } from '../payee/RequestsPage.tsx';

export const tree = (
  <World make={realWorld}>
    <RequestsPage name="requests" finder={() => import('../shared/finder.real.ts')} />
  </World>
);
start(tree);
