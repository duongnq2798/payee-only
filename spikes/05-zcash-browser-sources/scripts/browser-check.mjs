// Repeat the key calls from a real browser page (headless Edge or Chrome, DevTools protocol), so that
// CORS is enforced by the browser and not inferred from headers. Writes evidence/browser-check.json.
//   node scripts/browser-check.mjs [path-to-browser]
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ADDRESS_USED, GRPC_HEADERS, TXS, addressFilter, grpcFrame, grpcParse, grpcUrl, readJson, redact, writeJson,
} from './lib.mjs';

const exe = process.argv[2] ?? [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/usr/bin/chromium',
].find(existsSync);
const probe = readJson('evidence/probe-results.json');
const tip = readJson('evidence/lightwalletd-node.json').info.blockHeight;
const ZB = 'https://api.zecblock.com/v1';
const grpcBody = grpcFrame(addressFilter(probe.unusedAddress, tip)).toString('base64');
const rpcBody = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getrawtransaction', params: [TXS.v6, 1] });
const calls = [
  { name: 'CipherScan transaction v6', url: `${ZB}/transactions/${TXS.v6}/verbose` },
  { name: 'CipherScan address (used)', url: `${ZB}/addresses/${ADDRESS_USED}` },
  { name: 'ChainSafe GetTaddressTxids (unused address)', url: grpcUrl('https://zcash-mainnet.chainsafe.dev', 'GetTaddressTxids'), method: 'POST', headers: GRPC_HEADERS, bodyBase64: grpcBody, binary: true },
  { name: '3xpl sandbox transaction v6', url: `https://sandbox-api.3xpl.com/zcash/transaction/${TXS.v6}?data=transaction,events` },
  { name: 'Tatum no-key transaction v6', url: 'https://zcash-mainnet.gateway.tatum.io/', method: 'POST', headers: { 'content-type': 'application/json' }, body: rpcBody },
  { name: 'Trezor Blockbook v6', url: `https://zec1.trezor.io/api/v2/tx/${TXS.v6}` },
  { name: 'zecblockexplorer Blockbook v6', url: `https://zecblockexplorer.com/api/v2/tx/${TXS.v6}` },
];

// Runs inside the page.
const inPage = async (c) => {
  try {
    const body = c.bodyBase64 ? Uint8Array.from(atob(c.bodyBase64), (x) => x.charCodeAt(0)) : c.body;
    const r = await fetch(c.url, { method: c.method ?? 'GET', headers: c.headers, body, signal: AbortSignal.timeout(20000) });
    const bytes = new Uint8Array(await r.arrayBuffer());
    const text = c.binary ? btoa(String.fromCharCode(...bytes)) : new TextDecoder().decode(bytes);
    return { ok: r.ok, status: r.status, length: bytes.length, text };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
};

const server = createServer((_, res) => res.end('<!doctype html><title>spike 05</title>'));
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const pageOrigin = `http://127.0.0.1:${server.address().port}`;
const profile = mkdtempSync(join(tmpdir(), 'spike05-'));
const child = spawn(exe, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--disable-extensions', 'about:blank'], { stdio: 'ignore' });
let ws;
try {
  // The browser writes its debugging port and path into the profile; stderr is not reliable on Windows.
  const portFile = join(profile, 'DevToolsActivePort');
  for (let n = 0; n < 60 && !existsSync(portFile); n++) await new Promise((r) => setTimeout(r, 500));
  if (!existsSync(portFile)) throw new Error('browser did not start');
  await new Promise((r) => setTimeout(r, 500));
  const [debugPort, debugPath] = readFileSync(portFile, 'utf8').trim().split('\n');
  const wsUrl = `ws://127.0.0.1:${debugPort}${debugPath}`;
  ws = new WebSocket(wsUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const waiting = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); waiting.get(m.id)?.(m); };
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      waiting.set(++id, (m) => (m.error ? reject(new Error(m.error.message)) : resolve(m.result)));
      ws.send(JSON.stringify({ id, method, params, sessionId }));
    });
  const { product } = await send('Browser.getVersion');
  const { targetId } = await send('Target.createTarget', { url: pageOrigin });
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
  await new Promise((r) => setTimeout(r, 1500));
  const results = [];
  for (const c of calls) {
    const { result } = await send('Runtime.evaluate', { expression: `(${inPage})(${JSON.stringify(c)})`, awaitPromise: true, returnByValue: true }, sessionId);
    const v = result.value;
    let summary = `${v.length} bytes`;
    if (v.ok && c.binary) {
      const g = grpcParse(Buffer.from(v.text, 'base64'));
      summary = `grpc-status ${g.status}, ${g.messages.length} transactions`;
      writeJson('fixtures/chainsafe-address-unused.json', { source: 'chainsafe', url: c.url, method: 'POST', at: new Date().toISOString(), status: v.status, address: probe.unusedAddress, rangeEnd: tip, bodyBase64: v.text });
    } else if (v.ok) {
      const d = JSON.parse(v.text);
      summary += d.data?.decoded ? `, height ${d.data.decoded.height}` : d.data?.txCount != null ? `, txCount ${d.data.txCount}`
        : d.data?.transaction ? `, block ${d.data.transaction.block}` : d.result ? `, height ${d.result.height}` : d.blockHeight ? `, height ${d.blockHeight}` : '';
    }
    results.push({ name: c.name, url: c.url, method: c.method ?? 'GET', ok: v.ok, status: v.status, summary, error: v.error && redact(v.error) });
    console.log(c.name, v.ok ? `OK ${v.status} ${summary}` : `FAIL ${v.error ?? v.status}`);
  }
  writeJson('evidence/browser-check.json', { at: new Date().toISOString(), browser: product, pageOrigin: 'http://127.0.0.1:<random port>', results });
  await send('Browser.close').catch(() => {});
  console.log('browser pid', child.pid, 'page port', server.address().port, 'debug port', debugPort);
} finally {
  ws?.close();
  await new Promise((r) => (child.exitCode !== null ? r() : (child.once('exit', r), setTimeout(() => {
    if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F']);
    else child.kill();
    r();
  }, 5000))));
  server.close();
  await new Promise((r) => setTimeout(r, 2000));
  try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 }); } catch { console.log('profile left at', profile); }
}
