import { start } from '../ground/start.tsx';
import { NotFoundPage } from '../landing/NotFoundPage.tsx';

export const tree = <NotFoundPage name="404" />;
start(tree);
