import { defineConfig } from 'vitest/config';
import { checkoutFiles } from './scripts/checkout-files.ts';
import { pinned } from './scripts/pinned.ts';

// Without the plugins of vite.config.ts: no test looks at a style, and Tailwind would read every source file for each run.
export default defineConfig({
  define: { __PINNED__: JSON.stringify(pinned()), __CHECKOUT__: JSON.stringify(checkoutFiles()) },
  // On a busy computer the default limit of 5 s per test is too short.
  test: { include: ['test/**/*.test.{ts,tsx}'], testTimeout: 60_000, hookTimeout: 60_000 },
});
