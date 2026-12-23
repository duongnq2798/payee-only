// SIMULATED Noir Wallet for the gate page (R10 of docs/gate-feedback-6.md). It is no wallet: it holds no key, builds no
// transaction and talks to no network. Its shape, codes, texts, events and time limits are those READ FROM THE SOURCE of
// the extension (GitHub NoirWallet/noir-wallet, tag v2.3.0). Nothing here was observed at a running wallet.
//
// Where each part was read (packages/extension/src):
//   content-script/inject-provider.ts
//     window.noirwallet, a frozen object with isNoirWallet, version, zcash { request, on, removeListener, disconnect };
//     an error that arrives as a text becomes code -32603 with that text (line 198); no answer within 300 s becomes code
//     4900 "Noir Wallet request timed out." (line 265); the EVM wallet of the same extension is announced by EIP-6963 and
//     becomes window.ethereum when nothing else is there; the event noirwallet#initialized at the end.
//   background/dapp-handler.ts
//     the answers of the zcash_ methods; "User rejected the transaction" (line 1270) for the decline button, for a window
//     that was closed or closed itself after 2 minutes, and for a lock while the window is open; thrown before anything is
//     built. A new request that needs a window, and a revoked site, end the open window the same way. A locked wallet
//     answers balance and maximum with "Not authorized. Call zcash_requestAccounts first.", and opens an unlock window
//     first when it is asked to connect or to pay. An uncertain broadcast answers with the text of
//     transaction-status-copy.ts (line 20). accountsChanged carries [] when the wallet locks and null when the site has no
//     authorized account any more (lines 2738 to 2740).
//
// Different from the source: zcash_getPublicKey is missing, and the wallet lives in the page, so a reload or a second tab
// gets a new wallet. The SIMULATED wallet of review7/safety/_s.ts has both: one wallet for all tabs, alive across a reload.
export const NOIR_SIM_VERSION = 'SIMULATED (2.3.0, read from source)';
export const NOIR_SIM_RDNS = 'simulated.noir.test';
export const NOIR_DECLINE_TEXT = 'User rejected the transaction';

/** Source text of a function that announces an EVM wallet by EIP-6963 (used by this file and by drive-noir-sim.ts). */
export const ANNOUNCE = `((info, provider) => {
  const say = () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: Object.freeze({ info, provider }) }));
  window.addEventListener('eip6963:requestProvider', say);
  say();
})`;

export interface NoirSimOptions {
  transparent: string;
  shielded: string;
  /** The transaction id that a payment of this wallet gets: SIMULATED, not a real id. */
  txid: string;
  evmAccount: string;
  maxAmount?: string;
  fee?: string;
  /** Limits of the source, in ms; a script makes them shorter. */
  requestTimeoutMs?: number;
  approvalMs?: number;
  /** Time from the approval to the broadcast. */
  buildMs?: number;
}

/** What the wallet tells the script (binding `__noirSimReport` of the page). `asked`: zcash_sendTransaction was called. */
export type NoirSimReport =
  | { kind: 'asked'; to: string; amount: string; fundingSource: string }
  /** The payment left the wallet, whether or not the page still waits for the answer. */
  | { kind: 'broadcast'; to: string; amount: string; txid: string };

/**
 * Init script that installs the SIMULATED wallet. The script that drives the page is its user, through window.__noirSim:
 * approve(outcome), decline(), lock(), unlock(), revoke(), emit(), and the fields `locked`, `balanceError` and `approvalMs`
 * (how long the next window stays open).
 */
export function noirSimInit(o: NoirSimOptions): string {
  const cfg = {
    maxAmount: '0.0499',
    fee: '0.0001',
    requestTimeoutMs: 300_000,
    approvalMs: 120_000,
    buildMs: 400,
    version: NOIR_SIM_VERSION,
    declined: NOIR_DECLINE_TEXT,
    ...o,
  };
  return `(() => {
  const CFG = ${JSON.stringify(cfg)};
  const report = (r) => window.__noirSimReport && window.__noirSimReport(r);
  const listeners = new Map();
  const emit = (chain, name, data) => { for (const f of [...(listeners.get(chain + ':' + name) || [])]) f(data); };
  const sim = (window.__noirSim = {
    simulated: true, locked: false, authorized: false, balanceError: null, approvalMs: CFG.approvalMs, window: null, requests: [], evmRequests: [], activity: [],
    emit: (data) => emit('zcash', 'accountsChanged', data),
    /** The idle lock: open approvals are cancelled, the site hears []. */
    lock() { sim.locked = true; if (sim.window) sim.window.answer({ approved: false }); sim.emit([]); },
    unlock() { sim.locked = false; for (const f of waiting.splice(0)) f(); if (sim.authorized) sim.emit(accounts()); },
    /** The user removes the site in Connected dApps: the site hears null. */
    revoke() { sim.authorized = false; if (sim.window) sim.window.answer({ approved: false }); sim.emit(null); },
    decline() { sim.window.answer({ approved: false }); },
    /** outcome: sent | uncertain | failed | lost (sent, but the page never gets an answer) */
    approve(outcome = 'sent', text) { sim.window.answer({ approved: true, outcome, text }); },
  });
  const waiting = [];
  const accounts = () => ({ transparent: CFG.transparent, shielded: CFG.shielded });
  const batch = () => ({ ...accounts(), accounts: [{ id: 'simulated:0', label: 'SIMULATED account', walletId: 'simulated', accountId: '0', addresses: accounts() }] });
  const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
  const ensure = () => {
    if (!sim.authorized || sim.locked) throw new Error('Not authorized. Call zcash_requestAccounts first.');
  };
  const unlocked = async () => { if (sim.locked) await new Promise((ok) => waiting.push(ok)); };
  const approval = () => new Promise((ok) => {
    if (sim.window) sim.window.answer({ approved: false });
    const close = setTimeout(() => answer({ approved: false, byItself: true }), sim.approvalMs);
    const answer = (a) => { clearTimeout(close); sim.window = null; ok(a); };
    sim.window = { answer };
  });
  async function send(p) {
    await report({ kind: 'asked', to: p.to, amount: p.amount, fundingSource: p.fundingSource });
    await unlocked();
    ensure();
    const a = await approval();
    if (!a.approved) throw new Error(CFG.declined);
    const entry = { to: p.to, amount: p.amount, status: 'pending', txid: '' };
    sim.activity.push(entry);
    await sleep(CFG.buildMs);
    if (a.outcome === 'failed') { entry.status = 'failed'; throw new Error(a.text || 'Could not connect to Zcash. Try again in a moment.'); }
    if (a.outcome === 'uncertain') throw new Error('Transaction status is not available yet. Check Activity before trying again.');
    entry.txid = CFG.txid;
    await report({ kind: 'broadcast', to: p.to, amount: p.amount, txid: CFG.txid });
    if (a.outcome === 'lost') return new Promise(() => {});
    return CFG.txid;
  }
  async function zcash(method, params) {
    if (method === 'zcash_getAccounts') return sim.locked || !sim.authorized ? null : batch();
    if (method === 'zcash_requestAccounts') {
      await unlocked();
      if (sim.window) sim.window.answer({ approved: false });
      sim.authorized = true;
      return batch();
    }
    if (method === 'zcash_getBalance') {
      ensure();
      if (sim.balanceError) throw new Error(sim.balanceError);
      return { transparent: '0', shielded: '0.05', total: '0.05', spendable: '0.05', available: '0.05', accounts: [] };
    }
    if (method === 'zcash_getMaxTransfer') { ensure(); return { maxAmount: CFG.maxAmount, fee: CFG.fee }; }
    if (method === 'zcash_sendTransaction') return send(params[0]);
    if (method === 'zcash_disconnect') { sim.authorized = false; return null; }
    throw new Error('Unknown method: ' + method);
  }
  async function evm(method) {
    if (method === 'eth_chainId') return '0x38';
    if (method === 'eth_accounts') return [];
    if (method === 'eth_requestAccounts') return [CFG.evmAccount];
    throw new Error('Unknown method: ' + method);
  }
  /** The bridge between page and background: an error arrives as a text, and the wait has a limit. */
  const bridge = (handler, log) => (a) => new Promise((ok, no) => {
    const fail = (code, message) => no(Object.assign(new Error(message), { name: 'ProviderRpcError', code }));
    log.push(a.method);
    const limit = setTimeout(() => fail(4900, 'Noir Wallet request timed out.'), CFG.requestTimeoutMs);
    handler(a.method, a.params || []).then((v) => { clearTimeout(limit); ok(v); }, (e) => { clearTimeout(limit); fail(-32603, String(e.message)); });
  });
  const provider = (chain, request, more = {}) => {
    const p = {
      ...more,
      request,
      on(name, f) { const k = chain + ':' + name; if (!listeners.has(k)) listeners.set(k, new Set()); listeners.get(k).add(f); return p; },
      removeListener(name, f) { listeners.get(chain + ':' + name)?.delete(f); return p; },
    };
    return Object.freeze(p);
  };
  const zrq = bridge(zcash, sim.requests);
  const zp = provider('zcash', zrq, { disconnect: () => zrq({ method: 'zcash_disconnect', params: [] }).then(() => undefined) });
  const ep = provider('evm', bridge(evm, sim.evmRequests), { isNoirWallet: true, isConnected: () => true });
  Object.defineProperty(window, 'noirwallet', { value: Object.freeze({ isNoirWallet: true, version: CFG.version, request: zp.request, zcash: zp, ethereum: ep }), writable: false, configurable: false, enumerable: true });
  if (window.ethereum === undefined) window.ethereum = ep;
  ${ANNOUNCE}({ uuid: crypto.randomUUID(), name: 'Noir Wallet', rdns: '${NOIR_SIM_RDNS}', icon: '' }, ep);
  window.dispatchEvent(new Event('noirwallet#initialized'));
})()`;
}
