// One request to Blockchair (address dashboard). Not part of probe.mjs: this API rate-limits hard.
import { ADDRESS_USED, http, json, record, writeJson } from './lib.mjs';

const res = await http(`https://api.blockchair.com/zcash/dashboards/address/${ADDRESS_USED}`);
const body = json(res);
const out = record(res);
// Blockchair's context can echo the caller; keep only the fields about the request's outcome.
if (body?.context) out.body = { data: body.data, context: { code: body.context.code, error: body.context.error, state: body.context.state } };
delete out.bodyText;
writeJson('evidence/blockchair-address.json', out);
console.log(res.status, res.headers['access-control-allow-origin'] ?? 'no ACAO', body?.data?.[ADDRESS_USED]?.address?.transaction_count ?? body?.context?.code ?? res.error);
if (res.status === 200) writeJson('fixtures/blockchair-address-used.json', { source: 'blockchair', url: res.url, at: res.at, status: res.status, body: out.body });
