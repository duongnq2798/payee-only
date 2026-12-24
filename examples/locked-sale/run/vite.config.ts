import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { serveOnBothLoopbacks } from '../../../apps/gate/server/loopback.ts';

const here = dirname(fileURLToPath(import.meta.url));
const PORT = 5176;

/** Chrome takes `localhost` for 127.0.0.1 or [::1]: the page is served on both, and on no other address. */
const loopbacks: Plugin = {
  name: 'both-loopbacks',
  async configurePreviewServer(server) {
    const port = server.config.preview.port ?? PORT;
    await serveOnBothLoopbacks(server, port);
    server.printUrls = () => server.config.logger.info(`\n  Locked sale page: http://localhost:${port}/\n`);
  },
};

// `vite build` makes the real page. The mode `rehearsal` makes another folder, which only run/scripts/rehearse.ts serves.
export default defineConfig(({ mode }) => {
  const page = mode === 'rehearsal' ? 'rehearsal' : 'index';
  return {
    root: here,
    plugins: [react(), loopbacks],
    preview: { host: '127.0.0.1', port: PORT, strictPort: true, cors: false },
    build: { target: 'es2023', outDir: resolve(here, 'dist', page), emptyOutDir: true, rolldownOptions: { input: resolve(here, `${page}.html`) } },
  };
});
