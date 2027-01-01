import { start } from '../ground/start.tsx';
import { ShopsPage } from '../shops/ShopsPage.tsx';

export const tree = <ShopsPage name="shops" />;
start(tree);
