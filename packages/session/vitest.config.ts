import { defineConfig } from 'vitest/config';
// The long limits are for a computer that is busy with other work: the tests themselves take a minute together.
export default defineConfig({ test: { include: ['test/**/*.test.ts'], testTimeout: 60_000, hookTimeout: 300_000 } });
