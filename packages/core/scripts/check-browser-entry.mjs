// Bundles the "." entry for the browser. esbuild fails on any Node built-in it cannot resolve for platform=browser,
// so a successful bundle shows the entry is free of Node built-ins. The input list is also scanned for grpc and node: imports.
import { build } from 'esbuild';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('../src/index.ts', import.meta.url));
const r = await build({ entryPoints: [entry], bundle: true, platform: 'browser', format: 'esm', write: false, metafile: true, logLevel: 'silent', target: 'es2022' });
const inputs = Object.keys(r.metafile.inputs);
const bad = inputs.filter((i) => /grpc|proto-loader|\/node\//.test(i));
const nodeImports = Object.values(r.metafile.inputs).flatMap((v) => v.imports.map((i) => i.path)).filter((p) => p.startsWith('node:') || p.startsWith('fs') || p === 'path' || p === 'crypto');
const bytes = r.outputFiles[0].contents.length;
console.log(`browser bundle ok: ${inputs.length} modules, ${(bytes / 1024).toFixed(0)} KiB unminified, node: imports ${nodeImports.length}, node-only modules ${bad.length}`);
if (bad.length || nodeImports.length) {
  console.error('FAIL', { bad, nodeImports });
  process.exit(1);
}
