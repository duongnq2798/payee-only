// Ground truth from Node: plain gRPC to zec.rocks:443. Writes evidence/lightwalletd-node.json.
// Needs packages/core dependencies installed and packages/core/dist built.
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CORE, TXS, pbDecode, readJson, txFilter, writeJson } from './lib.mjs';

const grpc = createRequire(join(CORE, 'package.json'))('@grpc/grpc-js');
const { parseTransparentPrefix } = await import(pathToFileURL(join(CORE, 'dist', 'zcash', 'tx.js')));
const host = process.argv[2] ?? 'zec.rocks:443';
const client = new grpc.Client(host, grpc.credentials.createSsl());
const same = (b) => b;
const call = (method, msg) =>
  new Promise((resolve, reject) =>
    client.makeUnaryRequest(`/cash.z.wallet.sdk.rpc.CompactTxStreamer/${method}`, same, same, msg,
      new grpc.Metadata(), { deadline: Date.now() + 20000 }, (e, r) => (e ? reject(e) : resolve(r))));

const info = pbDecode(await call('GetLightdInfo', Buffer.alloc(0)));
const out = {
  at: new Date().toISOString(),
  host,
  info: { version: String(info[1]), chain: String(info[4]), blockHeight: Number(info[7]), gitCommit: String(info[8] ?? ''), buildDate: String(info[10] ?? ''), subversion: String(info[14] ?? '') },
  txs: {},
};
for (const [label, txid] of Object.entries(TXS)) {
  const raw = pbDecode(await call('GetTransaction', txFilter(txid)));
  const rawHex = raw[1].toString('hex');
  const p = parseTransparentPrefix(rawHex);
  out.txs[label] = {
    txid, height: Number(raw[2]), version: p.version, transparentInputs: p.transparentInputs,
    outputs: p.outputs.map((o) => ({ address: o.address, valueZat: String(o.valueZat) })), rawHex,
  };
}
client.close();
writeJson('evidence/lightwalletd-node.json', out);
const fixture = JSON.parse((await import('node:fs')).readFileSync(join(CORE, 'test', 'fixtures', 'zcash-tx.json'), 'utf8'));
for (const [label, t] of Object.entries(out.txs)) {
  const f = fixture.find((x) => x.txid === t.txid);
  console.log(label, t.height, `v${t.version}`, `in=${t.transparentInputs}`, `out=${t.outputs.length}`,
    'repo fixture:', f && f.height === t.height && f.rawHex === t.rawHex ? 'same bytes and height' : 'DIFFERENT');
}
console.log(out.info);
