import { realWorld } from '../ground/real.ts';
import { start } from '../ground/start.tsx';
import { World } from '../ground/world.tsx';
import { NewPage } from '../payee/NewPage.tsx';

export const tree = (
  <World make={realWorld}>
    <NewPage name="new" />
  </World>
);
start(tree);
