import '../styles/app.css';
import './late.css';
import { StrictMode, type ReactElement } from 'react';
import { createRoot, hydrateRoot } from 'react-dom/client';
import { Announcer } from './announce.tsx';
import { Failure } from './failure.tsx';

/** A page with what every page has: the screen for a failure, and the live region. The build renders the same, without the name: nothing fails there. */
export const whole = (tree: ReactElement, page?: string): ReactElement => (
  <Failure page={page}>
    {tree}
    <Announcer />
  </Failure>
);

/**
 * Starts a page. Every entry exports its tree and calls this with it: the build renders the same tree to HTML
 * (src/render.tsx), and there, outside a browser, this does nothing.
 */
export function start(tree: ReactElement): void {
  if (typeof document === 'undefined') return;
  const root = document.getElementById('root');
  if (!root) throw new Error('no #root');
  const app = <StrictMode>{whole(tree, root.dataset['page'])}</StrictMode>;
  if (root.hasChildNodes()) hydrateRoot(root, app);
  else createRoot(root).render(app);
  // Until now nothing on the page moved (late.css). The first pictures of the running page are drawn before anything may.
  requestAnimationFrame(() => requestAnimationFrame(() => void (root.dataset['started'] = '')));
  // The line for a page that does not start (scripts/document.ts).
  document.getElementById('late')?.remove();
}
