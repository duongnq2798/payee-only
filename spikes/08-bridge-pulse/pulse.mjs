// Can a web page see that the bridge which credits ZEC stands still, before a payer sends anything?
// Rule: every ZEC deposit and every ZEC withdrawal changes the supply of zec.omft.near on NEAR. When the supply is the
// same as some time ago, the bridge has recorded nothing since. Public reads only, no key, no 1Click call.
//
//   node pulse.mjs                     now, on each endpoint: is it moving, and may a foreign page read the answer (CORS)?
//   node pulse.mjs --at=<block>        the same question at a block of the past (nodes keep about a day and a half)
//   node pulse.mjs --sweep=<from>,<to> how long the supply stayed the same in a stretch of the past, read every 200 blocks
const HOSTS = ['https://near.api.pocket.network', 'https://free.rpc.fastnear.com', 'https://near.drpc.org'];
const LOOK_BACK = 1600; // NEAR blocks, about 15 minutes
const STEP = 200; // sweep: about 2 minutes
const PAUSE = 130; // sweep: milliseconds between two requests

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
async function rpc(host, method, params) {
  const r = await fetch(host, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://payee.example' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), signal: AbortSignal.timeout(15_000) });
  const body = await r.json();
  if (!body.result || body.result.error) throw new Error(`HTTP ${r.status}, ${body.error?.cause?.name ?? 'no result'}`);
  return { result: body.result, cors: r.headers.get('access-control-allow-origin') };
}
const block = async (host, at) => { const { result, cors } = await rpc(host, 'block', at ? { block_id: at } : { finality: 'final' }); return { height: result.header.height, ms: result.header.timestamp / 1e6, cors }; };
const supply = async (host, height) => JSON.parse(Buffer.from((await rpc(host, 'query', { request_type: 'call_function', block_id: height, account_id: 'zec.omft.near', method_name: 'ft_total_supply', args_base64: 'e30=' })).result.result).toString());
const utc = (ms) => new Date(ms).toISOString().slice(0, 19) + 'Z';

async function look(host, at) {
  const started = Date.now();
  const head = await block(host, at);
  const [now, then] = await Promise.all([supply(host, head.height), supply(host, head.height - LOOK_BACK)]);
  const took = Date.now() - started;
  if (now !== then) return `moving (${took} ms, CORS ${head.cors})`;
  // Standing still: find the last change, first in growing steps, then by halving.
  let same = head.height - LOOK_BACK, other = same - LOOK_BACK;
  while (await supply(host, other) === now) { same = other; other -= LOOK_BACK * 2; }
  while (same - other > 1) { const middle = Math.floor((same + other) / 2); if (await supply(host, middle) === now) same = middle; else other = middle; }
  const since = await block(host, same).catch(() => block(host, same + 1)); // a height can be without a block
  return `standing still since ${utc(since.ms)}, ${Math.round((head.ms - since.ms) / 60_000)} minutes at the time of the look (${utc(head.ms)}); first answer after ${took} ms, CORS ${head.cors}`;
}

async function sweep(from, to) {
  const host = 'https://near.drpc.org'; // keeps the state of the past longest
  const seen = [];
  const jobs = Array.from({ length: Math.floor((to - from) / STEP) + 1 }, (_, i) => from + i * STEP);
  await Promise.all(jobs.map(async (height, i) => { await sleep(i * PAUSE); seen[i] = { height, value: await supply(host, height).catch(async () => { await sleep(2000); return supply(host, height + 1); }) }; }));
  const [a, b] = [await block(host, from), await block(host, to)];
  const perBlock = (b.ms - a.ms) / (to - from);
  const runs = []; // stretches in which every read gave the same supply
  for (const s of seen) { const last = runs.at(-1); if (last && last.value === s.value) last.end = s.height; else runs.push({ value: s.value, start: s.height, end: s.height }); }
  const minutes = (r) => ((r.end - r.start) * perBlock) / 60_000;
  runs.sort((x, y) => minutes(y) - minutes(x));
  console.log(`${seen.length} reads, ${utc(a.ms)} to ${utc(b.ms)}, ${perBlock.toFixed(0)} ms per block, one read every ${((STEP * perBlock) / 60_000).toFixed(1)} minutes`);
  console.log('longest stretches without a change (at least this long):');
  for (const r of runs.slice(0, 6)) console.log(`  ${minutes(r).toFixed(0).padStart(4)} min  from ${utc(a.ms + (r.start - from) * perBlock)}`);
  for (const limit of [10, 15, 20, 25, 30]) console.log(`a rule "no change for ${limit} minutes" would have warned in ${runs.filter((r) => minutes(r) >= limit).length} stretch(es)`);
}

const option = /^--(at|sweep)=(\d+)(?:,(\d+))?$/.exec(process.argv[2] ?? '');
if (option?.[1] === 'sweep') await sweep(Number(option[2]), Number(option[3]));
else for (const host of HOSTS) console.log(host.padEnd(32), await look(host, option && Number(option[2])).catch((e) => `no answer: ${e.message}`));
