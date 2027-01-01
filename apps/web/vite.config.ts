import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { documentsInDev } from './scripts/dev.ts';
import { checkoutFiles } from './scripts/checkout-files.ts';
import { pinned } from './scripts/pinned.ts';
import { REACT_FILES, reactAlone } from './scripts/react-files.ts';

export default defineConfig({
  // No index.html anywhere: scripts/document.ts writes every document, and scripts/build.ts names the entries.
  appType: 'custom',
  plugins: [react(), tailwindcss(), documentsInDev(), reactAlone()],
  define: { __PINNED__: JSON.stringify(pinned()), __CHECKOUT__: JSON.stringify(checkoutFiles()) },
  // Without an index.html the dev server would learn of a dependency only when a page asks for it, and load the page twice.
  optimizeDeps: { entries: ['src/entries/*.tsx'] },
  server: { host: 'localhost', port: 5175, strictPort: true, cors: false },
  build: {
    target: 'es2023',
    // The policy allows files of the own origin only: no data: address and no helper that writes a script.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    rolldownOptions: {
      output: {
        // By itself a style sheet takes the name of a script that asks for it. Without that, one sheet with the same
        // content has one name in every build of scripts/build.ts, and a visitor loads it once.
        assetFileNames: ({ names }) => `assets/${names[0]?.endsWith('.css') ? 'style' : '[name]'}-[hash][extname]`,
        codeSplitting: { groups: REACT_FILES },
      },
      // A warning about nothing: viem's list of chains names a module of Node, in a part of viem that is in no bundle.
      onLog: (level, log, show) => void (/node:worker_threads.*[\\/]ox[\\/]/.test(log.message) || show(level, log)),
    },
  },
});
