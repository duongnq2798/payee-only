// Spike 05 probe. Read-only calls to public endpoints.
//   node scripts/probe.mjs            probe again (about 35 requests, at most 8 to any one host) and print
//   node scripts/probe.mjs --only=3xpl    probe one source again and merge it into the recorded results
//   node scripts/probe.mjs --offline  print the table from the recorded evidence, no network
// Blockchair is not called here (see scripts/blockchair.mjs). Run scripts/lightwalletd-node.mjs
// first for the ground truth, and scripts/browser-check.mjs for the real-browser results.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  ADDRESS_USED, CORE, GRPC_HEADERS, ORIGIN, ROOT, TXS, addressFilter, allowsOrigin, grpcFrame, grpcParse, grpcUrl,
  http, json, pbDecode, preflight, readJson, record, txFilter, unusedAddress, writeJson,
} from './lib.mjs';

const offline = process.argv.includes('--offline');
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7);
if (!offline) await probe();
print();

async function probe() {
  const truth = readJson('evidence/lightwalletd-node.json');
  const { parseTransparentPrefix } = await import(pathToFileURL(join(CORE, 'dist', 'zcash', 'tx.js')));
  const rows = [];
  const empty = unusedAddress();
  const wants = (id) => !only || only === id;
  const pause = () => new Promise((r) => setTimeout(r, 3000));
  const labels = ['v4', 'v5', 'v6', 'v6in'];

  // Compare a normalised answer with what lightwalletd returned to Node.
  const compare = (label, got) => {
    if (!got) return 'no answer';
    const t = truth.txs[label];
    const key = (o) => `${o.address}:${o.valueZat}`;
    const diff = [];
    if (got.height !== t.height) diff.push(`height ${got.height}`);
    if (got.transparentInputs !== t.transparentInputs) diff.push(`inputs ${got.transparentInputs}`);
    if (got.outputs.map(key).join() !== t.outputs.map(key).join()) diff.push('outputs differ');
    if (got.rawHex != null) {
      if (got.rawHex !== t.rawHex) diff.push('raw bytes differ');
      const p = parseTransparentPrefix(got.rawHex);
      if (p.transparentInputs !== t.transparentInputs || p.outputs.length !== t.outputs.length) diff.push('parsed raw differs');
    }
    return diff.length ? diff.join('; ') : 'match';
  };
  const failText = (res, body) => res.error ?? (res.status !== 200 ? `HTTP ${res.status}` : body?.error?.message ?? 'not found');

  /** A source with one request per transaction. `read` returns the normalised facts or null. */
  async function txSource({ id, name, host, wanted = labels, request, read, preflightFor, paced = false, fixtures = true }) {
    const row = { id, name, host, cors: '-', preflight: '-', tx: {}, raw: false, address: '-' };
    const evidence = [];
    if (preflightFor) {
      const p = await preflight(...preflightFor);
      evidence.push(record(p));
      row.preflight = `${p.status} ${p.headers['access-control-allow-origin'] ?? 'no ACAO'}`;
    }
    for (const label of wanted) {
      const [url, init] = request(TXS[label]);
      if (paced) await pause();
      const res = await http(url, init);
      const body = json(res);
      const facts = res.status === 200 && body ? read(body) : null;
      evidence.push({ label, ...record(res), request: init?.body ? JSON.parse(init.body) : undefined, facts: facts && { ...facts, rawHex: facts.rawHex ? `${facts.rawHex.length / 2} bytes` : null } });
      row.cors = res.headers['access-control-allow-origin'] ?? 'none';
      row.tx[label] = facts ? compare(label, facts) : failText(res, body);
      if (facts?.rawHex) row.raw = true;
      if (facts && fixtures && label !== 'v6in') writeJson(`fixtures/${id}-tx-${label}.json`, { source: id, url, method: res.method, at: res.at, status: res.status, body });
    }
    rows.push(row);
    writeJson(`evidence/${id}.json`, evidence);
    return { row, evidence };
  }

  const txOutputs = (vout) => vout.map((o) => ({ address: o.scriptPubKey?.addresses?.[0] ?? null, valueZat: String(o.valueZat) }));
  const zcashd = (hex, d) => (d && typeof d.height === 'number'
    ? { height: d.height, transparentInputs: d.vin.length, outputs: txOutputs(d.vout), rawHex: hex } : null);

  if (wants('cipherscan')) {
    // CipherScan / ZecBlock
    const ZB = 'https://api.zecblock.com/v1';
    const zb = await txSource({
      id: 'cipherscan', name: 'CipherScan / ZecBlock API', host: 'api.zecblock.com',
      request: (t) => [`${ZB}/transactions/${t}/verbose`],
      read: (b) => zcashd(b.data?.hex, b.data?.decoded),
    });
    for (const [kind, address] of [['used', ADDRESS_USED], ['unused', empty]]) {
      const res = await http(`${ZB}/addresses/${address}`);
      const body = json(res);
      const count = body?.data?.txCount;
      zb.evidence.push({ label: `address-${kind}`, ...record(res), txCount: count });
      zb.row.address = `${zb.row.address === '-' ? '' : zb.row.address + ', '}${kind}=${count ?? failText(res, body)}`;
      if (typeof count === 'number') writeJson(`fixtures/cipherscan-address-${kind}.json`, { source: 'cipherscan', url: res.url, at: res.at, status: res.status, body });
    }
    writeJson('evidence/cipherscan.json', zb.evidence);
  }

  if (wants('3xpl')) {
    // 3xpl public sandbox (answers 429 to quick successive requests, so it is paced)
    const XPL = 'https://sandbox-api.3xpl.com/zcash';
    const xpl = await txSource({
      id: '3xpl', name: '3xpl public sandbox', host: 'sandbox-api.3xpl.com', wanted: ['v4', 'v5', 'v6'], fixtures: false,
      paced: true,
      request: (t) => [`${XPL}/transaction/${t}?data=transaction,events`],
      read: (b) => {
        const tx = b.data?.transaction;
        if (!tx || tx.block === null) return null;
        const t = b.data.events['zcash-main'].filter((e) => /^t[13]/.test(e.address));
        return {
          height: tx.block,
          transparentInputs: t.filter((e) => e.effect.startsWith('-')).length,
          outputs: t.filter((e) => e.effect.startsWith('+')).map((e) => ({ address: e.address, valueZat: e.effect.slice(1) })),
          rawHex: null,
        };
      },
    });
    for (const [kind, address] of [['used', ADDRESS_USED], ['unused', empty]]) {
      await pause();
      const res = await http(`${XPL}/address/${address}?data=address,balances,events&limit=10`);
      const body = json(res);
      const count = body?.data?.address?.events?.['zcash-main'];
      xpl.evidence.push({ label: `address-${kind}`, ...record(res), eventCount: count });
      xpl.row.address = `${xpl.row.address === '-' ? '' : xpl.row.address + ', '}${kind}=${count ?? failText(res, body)}`;
    }
    writeJson('evidence/3xpl.json', xpl.evidence);
  }

  if (!only) {
    // Tatum gateway without a key (see README: terms)
    const TATUM = 'https://zcash-mainnet.gateway.tatum.io/';
    await txSource({
      id: 'tatum', name: 'Tatum gateway, no key', host: 'zcash-mainnet.gateway.tatum.io', wanted: ['v4', 'v5', 'v6'],
      preflightFor: [TATUM, 'content-type'],
      request: (t) => [TATUM, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getrawtransaction', params: [t, 1] }) }],
      read: (b) => zcashd(b.result?.hex, b.result),
    });

    // Blockbook instances and other explorers
    const blockbook = (b) => (b.txid ? {
      height: b.blockHeight, transparentInputs: b.vin.filter((v) => v.txid).length,
      outputs: b.vout.map((o) => ({ address: o.addresses?.[0] ?? null, valueZat: o.value })), rawHex: b.hex ?? null,
    } : null);
    for (const [id, name, host] of [['trezor', 'Trezor Blockbook', 'zec1.trezor.io'], ['zecblockexplorer', 'zecblockexplorer.com (Blockbook)', 'zecblockexplorer.com']]) {
      await txSource({ id, name, host, wanted: ['v6'], request: (t) => [`https://${host}/api/v2/tx/${t}`], read: blockbook, fixtures: false });
    }
    for (const [id, name, url, init] of [
      ['zcashexplorer', 'zcashexplorer.app', `https://mainnet.zcashexplorer.app/api/v1/transactions/${TXS.v6}`],
      ['publicnode', 'PublicNode (zcash-rpc host)', 'https://zcash-rpc.publicnode.com', 'rpc'],
      ['drpc', 'dRPC', 'https://zcash.drpc.org', 'rpc'],
      ['nownodes', 'NOWNodes (needs key)', 'https://zec.nownodes.io', 'rpc'],
    ]) {
      const res = await http(url, init && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getrawtransaction', params: [TXS.v6, 1] }) });
      const why = res.error ?? `HTTP ${res.status} ${json(res)?.error?.message ?? res.bytes.toString().slice(0, 60)}`.trim();
      rows.push({ id, name, host: new URL(url).host, cors: res.headers['access-control-allow-origin'] ?? 'none', preflight: '-', tx: { v6: why }, raw: false, address: '-' });
      writeJson(`evidence/${id}.json`, [record(res)]);
    }
  }

  if (!only) {
    // ChainSafe gRPC-web. No documented limit, so the request count is kept low.
    const CS = 'https://zcash-mainnet.chainsafe.dev';
    {
      const row = { id: 'chainsafe', name: 'ChainSafe gRPC-web proxy', host: 'zcash-mainnet.chainsafe.dev', cors: '-', preflight: '-', tx: {}, raw: true, address: '-' };
      const evidence = [];
      const pre = await preflight(grpcUrl(CS, 'GetTransaction'), 'content-type,x-grpc-web');
      evidence.push(record(pre));
      row.preflight = `${pre.status} ${allowsOrigin(pre) ? 'allows origin, ' + pre.headers['access-control-allow-headers'] : 'refused'}`;
      const rpc = async (label, method, message) => {
        const res = await http(grpcUrl(CS, method), { method: 'POST', headers: GRPC_HEADERS, body: grpcFrame(message) });
        const parsed = grpcParse(res.bytes);
        evidence.push({ label, ...record(res, { binary: true }), grpcStatus: parsed.status, messages: parsed.messages.length });
        row.cors = res.headers['access-control-allow-origin'] ?? 'none';
        return { res, ...parsed };
      };
      const info = await rpc('info', 'GetLightdInfo', Buffer.alloc(0));
      let tip = truth.info.blockHeight;
      if (info.messages[0]) {
        const f = pbDecode(info.messages[0]);
        tip = Number(f[7]);
        row.info = { blockHeight: tip, gitCommit: String(f[8]), subversion: String(f[14]), sameBuildAsZecRocks: String(f[8]) === truth.info.gitCommit };
        evidence.at(-1).decoded = row.info;
      }
      for (const label of ['v4', 'v5', 'v6']) {
        const r = await rpc(label, 'GetTransaction', txFilter(TXS[label]));
        if (r.status !== '0' || !r.messages[0]) { row.tx[label] = r.res.error ?? `HTTP ${r.res.status} grpc ${r.status}`; continue; }
        const f = pbDecode(r.messages[0]);
        const rawHex = f[1].toString('hex');
        const p = parseTransparentPrefix(rawHex);
        row.tx[label] = compare(label, { height: Number(f[2]), transparentInputs: p.transparentInputs, outputs: p.outputs.map((o) => ({ address: o.address, valueZat: String(o.valueZat) })), rawHex });
        writeJson(`fixtures/chainsafe-tx-${label}.json`, { source: 'chainsafe', url: r.res.url, method: 'POST', at: r.res.at, status: r.res.status, requestBase64: grpcFrame(txFilter(TXS[label])).toString('base64'), bodyBase64: r.res.bytes.toString('base64') });
      }
      const history = await rpc('address-used', 'GetTaddressTxids', addressFilter(ADDRESS_USED, tip));
      row.address = `used=${history.status === '0' ? history.messages.length : `grpc ${history.status}`}`;
      if (history.status === '0') writeJson('fixtures/chainsafe-address-used.json', { source: 'chainsafe', url: history.res.url, method: 'POST', at: history.res.at, status: 200, address: ADDRESS_USED, rangeEnd: tip, bodyBase64: history.res.bytes.toString('base64') });
      rows.push(row);
      writeJson('evidence/chainsafe.json', evidence);
    }

    // Other lightwalletd / Zaino hosts: does any of them speak gRPC-web?
    for (const host of ['zec.rocks', 'na.zec.rocks', 'eu.zec.rocks', 'ap.zec.rocks', 'sa.zec.rocks', 'zaino.unsafe.zec.rocks', 'zec-node.cakewallet.com', 'zec.0xrpc.io']) {
      const url = grpcUrl(`https://${host}`, 'GetLightdInfo');
      const pre = await preflight(url, 'content-type,x-grpc-web');
      const res = await http(url, { method: 'POST', headers: GRPC_HEADERS, body: grpcFrame(Buffer.alloc(0)) });
      const note = res.error ?? `POST ${res.status} ${res.headers['content-type'] ?? ''} ${res.headers['grpc-message'] ?? ''}`.trim();
      rows.push({ id: `grpcweb-${host}`, name: `gRPC-web on ${host}`, host, cors: res.headers['access-control-allow-origin'] ?? 'none', preflight: pre.error ?? String(pre.status), tx: { v6: note }, raw: false, address: '-' });
      writeJson(`evidence/grpcweb-${host}.json`, [record(pre), record(res)]);
    }
  }

  if (only) {
    const old = readJson('evidence/probe-results.json');
    const merged = old.rows.map((r) => rows.find((n) => n.id === r.id) ?? r);
    writeJson('evidence/probe-results.json', { ...old, partialRerun: { at: new Date().toISOString(), only, unusedAddress: empty }, rows: merged });
  } else writeJson('evidence/probe-results.json', { at: new Date().toISOString(), origin: ORIGIN, unusedAddress: empty, rows });
}

function print() {
  const { at, rows, unusedAddress: empty } = readJson('evidence/probe-results.json');
  console.log(`Probe of ${at}, Origin ${ORIGIN}. Unused address: ${empty}`);
  console.log('Compared with lightwalletd (zec.rocks) from Node: height, transparent input count, outputs, raw bytes.\n');
  console.log('| Source | ACAO | Preflight | v4 | v5 | v6 | v6 with input | Raw bytes | Address history |');
  console.log('|---|---|---|---|---|---|---|---|---|');
  const cell = (s) => String(s ?? 'not run').replaceAll('|', '/').replace(/\s+/g, ' ').slice(0, 90);
  for (const r of rows) console.log(`| ${[r.name, r.cors, r.preflight, r.tx.v4, r.tx.v5, r.tx.v6, r.tx.v6in, r.raw ? 'yes' : 'no', r.address].map(cell).join(' | ')} |`);
  if (existsSync(join(ROOT, 'evidence', 'browser-check.json'))) {
    const b = readJson('evidence/browser-check.json');
    console.log(`\nReal browser (${b.browser}), page origin ${b.pageOrigin}, ${b.at}:`);
    for (const r of b.results) console.log(`  ${r.name}: ${r.ok ? `readable, HTTP ${r.status}, ${r.summary}` : `blocked or failed: ${r.error ?? `HTTP ${r.status}`}`}`);
  }
}
