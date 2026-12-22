import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { createPublicClient } from 'viem';
import { bsc } from 'viem/chains';
import { defineConfig, type Connect, type Plugin } from 'vite';
import { gateHandler, type PinReader } from './server/endpoints.ts';
import { readTransport } from './src/rpc.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '../..');

/** Local-only endpoints: evidence files, deployment pin, init code. In the dev server and in vite preview. */
function gateEndpoints(): Plugin {
  const handler = gateHandler({
    evidenceDir: resolve(root, 'evidence/g1'),
    deployDir: resolve(root, 'contracts/deployments'),
    artifact: resolve(root, 'contracts/out/InvoiceFactory.sol/InvoiceFactory.json'),
    // The pin check asks the public RPC endpoints itself; it does not believe the page.
    reader: createPublicClient({ chain: bsc, transport: readTransport() }) as unknown as PinReader,
  });
  const attach = (middlewares: Connect.Server) => {
    middlewares.use((req, res, next) => void handler(req, res, next));
  };
  return {
    name: 'gate-endpoints',
    configureServer: (server) => attach(server.middlewares),
    configurePreviewServer: (server) => attach(server.middlewares),
  };
}

export default defineConfig({
  plugins: [react(), gateEndpoints()],
  // No CORS: a page of another origin gets no permission to read an answer or to send the x-gate header.
  server: { host: '127.0.0.1', port: 5174, strictPort: true, cors: false, fs: { allow: [root] } },
  preview: { host: '127.0.0.1', port: 5174, strictPort: true, cors: false },
  build: { target: 'es2023' },
});
