// The dev server's documents: every page of src/pages.ts at its clean address, the files for shops, and three pages that
// exist only here.
import type { Plugin } from 'vite';
import { PAGES, entryOf } from '../src/pages.ts';
import { checkoutContents } from './checkout-files.ts';
import { documentOf } from './document.ts';

/** Pages for the people who build the app: every part of the kit, every state of every page, and a bench for the hooks of the ground. Never built. */
const WORKSHOP = [
  { name: 'kit', path: '/_kit', title: 'Kit' },
  { name: 'states', path: '/_states', title: 'States' },
  { name: 'ground', path: '/_ground', title: 'Ground' },
].map((p) => ({ ...p, description: 'For development only.', indexed: false, live: true, ground: 'dark' as const }));

const SERVED = [...PAGES, ...WORKSHOP];

export function documentsInDev(): Plugin {
  return {
    name: 'documents-in-dev',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        // Not with URL, which throws for `//`.
        const path = (req.url ?? '/').replace(/[?#].*$/s, '');
        const file = path.startsWith('/checkout/') ? checkoutContents().get(path) : undefined;
        if (file) return void res.setHeader('content-type', 'text/javascript; charset=utf-8').end(file);
        const page = SERVED.find((p) => p.path === path);
        if (!page || req.method !== 'GET') return next();
        server
          .transformIndexHtml(path, documentOf({ page, root: '', script: `/src/entries/${entryOf(page.name)}.tsx`, policy: null }))
          .then((html) => res.setHeader('content-type', 'text/html; charset=utf-8').end(html), next);
      });
    },
  };
}
