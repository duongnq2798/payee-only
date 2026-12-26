import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { UserRejectedError } from '@rhea-finance/zcash-wallet-adapter/core';
import {
  BNB_RPC_URL,
  CREATE2_DEPLOYER,
  FACTORY_DEPLOY_SALT,
  QuoteValidationError,
  RouteError,
  USDT_BNB,
  buildQuoteRequest,
  chainIdProblem,
  decodePayLink,
  decodeReceiptLink,
  encodePayLink,
  encodeReceiptLink,
  formatZatoshi,
  hasCode,
  implementationAddress,
  invoiceAddress as deriveInvoiceAddress,
  invoiceFactoryAbi,
  invoiceId as deriveInvoiceId,
  invoiceSettledEvent,
  isMainnetTransparentAddress,
  isSanctioned,
  readSettlementHistory,
  readSettlementRecord,
  refHash as deriveRefHash,
  remoteText,
  toContractTerms,
  validateQuoteResponse,
  validateTerms,
  verifyReceipt,
  type QuoteRequest,
  type QuoteResponse,
  type RefundAddressAssessment,
  type SettlementHistory,
  type SettlementRecord,
  type StatusResponse,
  type Terms,
  type VerifyResult,
} from '@zecpay/core';
import { concat, encodeFunctionData, formatUnits, getAddress, getCreate2Address, keccak256, parseAbi, parseEventLogs, parseUnits, type Address, type Hex } from 'viem';
import { EvidenceLog, toJson, ADAPTER_VERSION } from './evidence';
import { realEnv, type EvmTx, type GateEnv } from './env';
import {
  CLOCK_BLOCK_MS,
  CLOCK_WARN_MS,
  MAX_ZAT_PER_RUN,
  MIN_SEND_MARGIN_MS,
  STALE_QUOTE_MS,
  UNCLEAR_WAIT_MS,
  TxFailed,
  addressKind,
  clock,
  clockSkewMs,
  PageError,
  confirmTx,
  errorKind,
  evmAskedText,
  evmErrorKind,
  evmWalletCode,
  errorText,
  destinationLink,
  forEvidence,
  minutes,
  openOutcomeText,
  overCap,
  providerCode,
  readPreflight,
  realQuoteProblem,
  releasesSendLock,
  remoteJson,
  remoteValue,
  requestMatchesDeployment,
  requestTimeProblem,
  routeCriterion,
  routeHashColumn,
  sendTimeLeft,
  shieldedCriterion,
  txidFromAnswer,
  type Crit,
  type Preflight,
  type RouteHashColumn,
} from './guards';
import { SIM_LABEL, mockEnv, type MockEnv, type MockFault } from './mock';
import {
  addEvidenceFile,
  clearRun,
  deploySentKey,
  discardUnreadable,
  dropDiscarded,
  fingerprint,
  invoiceLockKey,
  isLocked,
  loadDeploySent,
  loadRun,
  lockKey,
  peekDiscarded,
  readLocks,
  runKey,
  saveDeploySent,
  saveDiscarded,
  saveRun,
  setLocks,
  type RealQuote,
  type Request,
  type SavedRun,
  type TxidSource,
} from './store';
import { chooseWallet, walletLabel, watchWallets, type Announced, type Eip1193, type WalletChoice } from './wallets';

const erc20Abi = parseAbi(['function balanceOf(address) view returns (uint256)']);
const NOIR_INSTALL = 'https://chromewebstore.google.com/detail/noir-wallet/mfoghjbpfanobmnoemoepenjjcmfpmdn';
const MAX_USDT = 2;
/** The amount of one Gate G1 payment. Above the smallest amount the route accepts, which moves around 1 USDT. */
const GATE_USDT = '1.5';
const TRACK_LIMIT_MS = 60 * 60 * 1000;
const TERMINAL = ['SUCCESS', 'REFUNDED', 'FAILED'];
const ORIGIN = typeof location === 'undefined' ? 'http://localhost:5174' : location.origin;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Reason lines of steps 5 and 6. While the outcome of Pay is unclear, the first one stands alone. */
const UNCLEAR = 'the wallet was already asked to pay this deposit address or invoice: follow the three steps in step 6';
const RESTORED = 'this quote was restored from this browser and is shown only: create a new real quote';
const MISMATCH = 'the deployment file does not pass its own checks (step 1)';
const NO_MATCH = 'the saved request does not match the deployment file; discard the run';
const NOT_WRITTEN = 'the evidence file could not be written (last write failed)';
/** R3: when an unclear run may be discarded; in the box of the steps and in the question before it is discarded. */
const DISCARD_ONLY =
  `Discard this run only when all four are true: at least ${UNCLEAR_WAIT_MS / 60_000} minutes have passed since the attempt; the wallet has finished syncing; Activity has no entry for this payment, or shows it as Cancelled or Failed; the shielded balance has not gone down.`;
/** The wallet stops answering after 5 minutes (Noir Wallet 2.3.0, inject-provider.ts line 186, read from source). */
const ANSWER_OVERDUE_MS = 6 * 60 * 1000;
/** R4 */
const WALLET_SILENT = 'Noir Wallet is locked, or this page is no longer connected to it. Nothing was sent. Unlock the wallet, press Connect Noir Wallet in step 3, then press Pay again.';

interface Deployment {
  source: string;
  factory: Address;
  implementation: Address;
  initCodeHash: Hex | null;
  salt: Hex | null;
  deployer: Address | null;
  pinned: { transactionHash?: string; blockNumber?: number } | null;
  /** How the factory address was recomputed from the committed prediction. */
  recomputed: string;
}
type DepCheck = { state: 'checking' | 'deployed' | 'absent' | 'mismatch' | 'error'; detail: string };
interface DryQuote {
  req: QuoteRequest;
  res: QuoteResponse;
  amountInZat: bigint;
  amountInFormatted: string;
  skewMs: number | null;
}
interface EvmPreview extends EvmTx {
  kind: 'deploy' | 'settle';
  /** The wallet the preview was prepared with; signing uses the same one. */
  provider: Eip1193 | null;
  walletLabel: string;
}
interface TimelineRow {
  at: string;
  status: string;
  origin: RouteHashColumn;
  dest: RouteHashColumn;
  /** Set when the route answered with a record that cannot be read at all (for example a `swapDetails` that is no object). */
  problem?: string;
}
/** The actions that wait for the evidence write (W1), and where their notice is shown. */
type WriteStop = { at: 'deploy' | 'quote' | 'pay' | 'settle'; why: string };
/** X2, X6: what an action that asks a wallet (or the route for a real quote) waits for now. A state of the action, not of the log. */
type WaitsFor = 'file' | 'check' | 'wallet';
const NO_HASHES: RouteHashColumn = { hashes: [], unreadable: [] };

const utc = (d = new Date()) => d.toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC');
// The text of an error on the screen: the page's and the library's own words whole, every other text (a wallet, a
// node, a transport) through the library's remoteText (src/guards.ts errorText).
const msg = errorText;
const zecExplorer = (h: string) => `https://blockchair.com/zcash/transaction/${h}`;
const bscTx = (h: string) => `https://bscscan.com/tx/${/^0x/i.test(h) ? `0x${h.slice(2)}` : `0x${h}`}`;
const short = (s: string) => (s ? `${s.slice(0, 8)}...${s.slice(-6)}` : '');
// The route's terms do not allow its API data to be kept: these are the only fields that reach the evidence file.
const distilQuote = (req: QuoteRequest, res: QuoteResponse) => ({
  request: req,
  response: {
    // A deposit address sent in answer to a dry request is refused by the validation and is not recorded either.
    // This is written before the answer is validated, so each field is a remote value: cut and written out.
    depositAddress: req.dry !== true ? remoteValue(res.quote.depositAddress) : res.quote.depositAddress === undefined || res.quote.depositAddress === null ? undefined : 'not recorded: sent in answer to a dry request',
    amountIn: remoteValue(res.quote.amountIn),
    amountOut: remoteValue(res.quote.amountOut),
    minAmountOut: remoteValue(res.quote.minAmountOut),
    deadline: remoteValue(res.quote.deadline),
    timeEstimate: remoteValue(res.quote.timeEstimate),
  },
  timestamp: remoteValue(res.timestamp),
});
// Only values with the form of a hash or an address are copied: the route cannot put text of its own into the file.
// An entry that cannot be read is recorded by its position and the kind of value (src/guards.ts routeHashColumn).
const withLinks = (c: RouteHashColumn, explorer: (h: string) => string | null) => c.hashes.map((hash) => ({ hash, explorerUrl: explorer(hash) }));
const addressOnly = (v: unknown) => (typeof v === 'string' && /^(0x[0-9a-fA-F]{40}|t[13][1-9A-HJ-NP-Za-km-z]{33})$/.test(v) ? v : undefined);
const distilStatus = (st: StatusResponse) => {
  const q = st.quoteResponse?.quoteRequest;
  const origin = routeHashColumn(st.swapDetails.originChainTxHashes, 'origin');
  const destination = routeHashColumn(st.swapDetails.destinationChainTxHashes, 'destination');
  return {
    observedAt: new Date().toISOString(),
    status: remoteText(st.status),
    origin: withLinks(origin, zecExplorer),
    destination: withLinks(destination, destinationLink),
    ...(origin.unreadable.length > 0 ? { originUnreadable: origin.unreadable } : {}),
    ...(destination.unreadable.length > 0 ? { destinationUnreadable: destination.unreadable } : {}),
    recipient: addressOnly(q?.recipient),
    refundTo: addressOnly(q?.refundTo),
  };
};
// What the page shows for a refused quote. The address of a dry answer is never shown: it must not be paid.
const quoteErrorText = (e: unknown) =>
  e instanceof QuoteValidationError
    ? `quote rejected: ${e.problems.map((p) => (p.code === 'DRY_DEPOSIT_ADDRESS' ? `${p.code} (expected ${p.expected}; the address that was sent is not shown)` : `${p.code} (expected ${p.expected}, got ${p.actual})`)).join('; ')}`
    : msg(e);
// Error text for the evidence file: nothing the route sent back.
const routeError = (e: unknown) =>
  e instanceof QuoteValidationError ? { rejected: e.problems.map((p) => p.code) } : e instanceof RouteError ? { code: e.code, httpStatus: e.httpStatus } : errorKind(e);
function EvmPreviewBox({ p, busy, onSend, onCancel }: { p: EvmPreview; busy: boolean; onSend: () => void; onCancel: () => void }) {
  return (
    <div>
      <p className="warn">Check this against your wallet prompt before you approve it.</p>
      <pre className="evm-preview">{`wallet:  ${p.walletLabel}\naccount: ${p.account}\nchain:   BNB Chain, id 56 (checked again before sending)\nto:      ${p.to}\nvalue:   0\ndata:    ${p.data.slice(0, 74)}${p.data.length > 74 ? '...' : ''} (${(p.data.length - 2) / 2} bytes)`}</pre>
      <button disabled={busy} onClick={onSend}>
        Open wallet to sign
      </button>
      <button disabled={busy} onClick={onCancel}>
        Cancel
      </button>
    </div>
  );
}

function Sim({ on }: { on: boolean }) {
  return on ? <div className="sim">{SIM_LABEL}</div> : null;
}
/** A raw panel. With `remote` it shows an answer of the route or of a wallet: every key and text of it is cut and written out. */
function Raw({ title, v, remote = false }: { title: string; v: unknown; remote?: boolean }) {
  const shown = remote ? remoteJson(v) : v;
  return (
    <details open>
      <summary>{title}</summary>
      <pre>{typeof shown === 'string' ? shown : toJson(shown)}</pre>
    </details>
  );
}
/** W1: what the page shows when the entry of an action is in no written file. The action did not happen. */
function NotWritten({ why, onRetry }: { why: string; onRetry: () => void }) {
  return (
    <p className="err not-written">
      The evidence file could not be written ({why}). Nothing was sent. <button onClick={onRetry}>Write again</button>
    </p>
  );
}
/** X2, X6: the line of a step while its action waits. Pay has its own text for the open wallet window. */
function Waits({ on, asks = 'wallet', slow = '' }: { on: WaitsFor | undefined; asks?: 'wallet' | 'route'; slow?: string }) {
  if (!on) return null;
  return (
    <p className="warn waits">
      {on === 'file'
        ? `Writing the evidence file. The ${asks} has not been asked yet.`
        : on === 'check'
          ? `Last check before the transaction goes to the wallet. Nothing was sent yet.${slow}`
          : 'Waiting for the EVM wallet: answer in its window and stay on this page.'}
    </p>
  );
}
function Step({ n, title, sim, children }: { n: number; title: string; sim: boolean; children: ReactNode }) {
  return (
    <section id={`step-${n}`}>
      <h2>
        {n}. {title}
      </h2>
      <Sim on={sim} />
      {children}
    </section>
  );
}
const Tag = ({ s }: { s: string }) => <span className={`tag ${s}`}>{s}</span>;
/** One hash list of the route in the tracking table: the readable hashes, then what could not be read. `none`: said of an empty list. `odd`: said when a hash has no page to link to. */
function HashCell({ c, link, none, odd }: { c: RouteHashColumn; link: ((h: string) => string | null) | null; none?: string; odd?: string }) {
  return (
    <td>
      {c.hashes.map((h) => {
        const href = link?.(h);
        return href ? <a key={h} href={href} target="_blank" rel="noreferrer">{h.slice(0, 12)}... </a> : <code key={h}>{h.slice(0, 12)}... </code>;
      })}
      {none && c.hashes.length + c.unreadable.length === 0 && <span className="muted">{none}</span>}
      {odd && c.hashes.some((h) => destinationLink(h) === null) && <div className="muted">{odd}</div>}
      {c.unreadable.map((u) => (
        <div key={u} className="warn">
          cannot be read: {u}
        </div>
      ))}
    </td>
  );
}

function WalletPicker({ choice, wallets, picked, simulated, onPick }: { choice: WalletChoice; wallets: Announced[]; picked: string | null; simulated: boolean; onPick: (uuid: string) => void }) {
  return (
    <div className="wallet-choice">
      <p className="muted">Noir Wallet is also an EVM wallet. Use the wallet that holds your BNB.</p>
      {choice.state === 'one' && <p>EVM wallet: {choice.label}, the only one announced.</p>}
      {choice.state === 'fallback' && <p className="warn">EVM wallet: no wallet announced itself (EIP-6963). Using window.ethereum, which any extension may have set: check which wallet opens.</p>}
      {choice.state === 'none' && <p className="muted">EVM wallet: none announced (EIP-6963) and no window.ethereum.{simulated ? ' The simulated wallet is used.' : ''}</p>}
      {wallets.length > 1 && (
        <fieldset>
          <legend>Pick the EVM wallet for deploy and settle. Nothing can be prepared until one is picked.</legend>
          {wallets.map((w) => (
            <label key={w.uuid} className="check">
              <input type="radio" checked={picked === w.uuid} onChange={() => onPick(w.uuid)} />
              <span>
                {walletLabel(w)}
              </span>
            </label>
          ))}
        </fieldset>
      )}
    </div>
  );
}

function ClockNote({ skewMs }: { skewMs: number | null }) {
  if (skewMs === null) return <p className="warn">The route's answer has no readable time: the clock of this computer could not be compared. Check it.</p>;
  if (Math.abs(skewMs) <= CLOCK_WARN_MS) return null;
  return (
    <p className={Math.abs(skewMs) > CLOCK_BLOCK_MS ? 'err' : 'warn'}>
      The clock of this computer is {minutes(Math.abs(skewMs))} {skewMs > 0 ? 'ahead of' : 'behind'} the time in the route's answer
      {Math.abs(skewMs) > CLOCK_BLOCK_MS ? ': set the clock and take a new quote. Nothing can be paid until then.' : '.'}
    </p>
  );
}

export function App() {
  const mock = useMemo(() => new URLSearchParams(location.search).get('mock') === '1', []);
  const env = useMemo<GateEnv>(() => (mock ? mockEnv() : realEnv()), [mock]);
  // The stored run is read once, and what it says goes into the evidence file before anything else.
  const { loaded, saved, log, savedLocked, discardedNote, armAtLoad } = useMemo(() => {
    const loaded = loadRun(mock);
    // The version is the wallet's own word: cut and written out before it reaches the file.
    const log = new EvidenceLog(mock, () => remoteValue(env.wallet.extensionVersion) as string | null);
    const saved = loaded.state === 'ok' ? loaded.run : null;
    let discardedNote: ReturnType<typeof peekDiscarded> = null;
    if (saved) {
      log.add(0, 'run.restored', { previousEvidenceFiles: saved.evidenceFiles, savedAt: saved.savedAt, fromReceiptLink: saved.resumed, terms: saved.request.terms, invoiceAddress: saved.request.invoice, depositAddress: saved.depositAddress, zcashTxid: saved.txid || null, txidSource: saved.txidSource });
    } else {
      discardedNote = peekDiscarded(mock);
      if (discardedNote) log.add(0, 'run.previous-discarded', discardedNote);
      if (loaded.state === 'unreadable') log.add(0, 'run.unreadable');
    }
    const savedLocked = !!saved && isLocked(mock, saved.request.id, saved.depositAddress);
    // W2: a restored run in which the wallet was asked (a transaction id or a send lock). Its page loads are part of a
    // real run, so they write from the start.
    return { loaded, saved, log, savedLocked, discardedNote, armAtLoad: !!saved && (!!saved.txid || savedLocked) };
  }, [mock, env]);
  const [, bump] = useState(0);
  const rerender = useCallback(() => bump((x) => x + 1), []);
  useEffect(() => {
    log.onChange = rerender;
    rerender();
  }, [log, rerender]);
  // A page that is only looked at writes no evidence file: entries wait in memory until the operator's first click
  // and are written together with the first entry after it. A click made by a script does not count.
  // The exception (W2): the page load of a run in which the wallet was asked writes at once, and from then on every
  // entry, so that the route states seen while the operator only watches are in a file.
  useEffect(() => {
    if (armAtLoad) log.arm(true);
  }, [log, armAtLoad]);
  useEffect(() => {
    const arm = (e: Event) => {
      if (e.isTrusted) log.arm();
    };
    window.addEventListener('click', arm, true);
    return () => window.removeEventListener('click', arm, true);
  }, [log]);
  // The note of a discarded run leaves the browser only after it is in an evidence file.
  useEffect(() => {
    if (log.file && discardedNote) dropDiscarded(mock, discardedNote);
  }, [mock, log.file, discardedNote]);

  const resumed = saved?.resumed ?? false;
  // A restored quote is kept for display only, and only when something was or may have been sent for it. Otherwise it
  // is dropped: what the wallet is asked for must come from a quote validated by this page load.
  const restoredReal = saved?.real && (saved.txid || savedLocked) ? saved.real : null;
  /** Set when another tab changed the stored run: this tab stops acting. */
  const [stale, setStale] = useState(false);
  const [storeErr, setStoreErr] = useState('');
  /** W1: an action stopped because its entry is in no written evidence file. */
  const [writeStop, setWriteStop] = useState<WriteStop | null>(null);
  const [waits, setWaits] = useState<Partial<Record<WriteStop['at'], WaitsFor>>>({});
  const waitFor = (at: WriteStop['at'], what?: WaitsFor) => setWaits((w) => ({ ...w, [at]: what }));
  // 1 deployment
  const [dep, setDep] = useState<Deployment | null>(null);
  const [depCheck, setDepCheck] = useState<DepCheck>({ state: 'checking', detail: 'reading the deployment file' });
  const [initCode, setInitCode] = useState<{ ok: boolean; detail: string; data: Hex | null } | null>(null);
  const [depBusy, setDepBusy] = useState(false);
  const [depMsg, setDepMsg] = useState('');
  /** A deployment transaction that was sent and is not known to be over. Stored, so that a reload keeps it. */
  const depStored = useMemo(() => loadDeploySent(mock), [mock]);
  const [depSent, setDepSentState] = useState<Hex | null>(depStored.hash);
  const [depNoteErr, setDepNoteErr] = useState(depStored.unreadable ? `a stored note about a sent deployment transaction cannot be read (${depStored.unreadable})` : '');
  const setDepSent = useCallback(
    (hash: Hex | null) => {
      setDepSentState(hash);
      try {
        saveDeploySent(mock, hash, Date.now());
        setDepNoteErr('');
      } catch (e) {
        setDepNoteErr(hash ? `the note about the sent deployment transaction could not be stored (${msg(e)}): it is lost when this page is reloaded` : `the stored note about a deployment transaction could not be removed (${msg(e)})`);
      }
    },
    [mock],
  );
  /** W4: what the browser stores about a sent deployment transaction now; another tab may have written it. */
  const syncDeployNote = useCallback(() => {
    const now = loadDeploySent(mock);
    setDepSentState(now.hash);
    setDepNoteErr(now.unreadable ? `a stored note about a sent deployment transaction cannot be read (${now.unreadable})` : '');
    return now;
  }, [mock]);
  /** A confirmed deployment for which 56.json is not written yet. */
  const [pinPending, setPinPending] = useState<Hex | null>(null);
  const [pinBusy, setPinBusy] = useState(false);
  const pinning = useRef(false);
  // EVM wallets announced by EIP-6963
  const [wallets, setWallets] = useState<Announced[]>([]);
  const [pickedWallet, setPickedWallet] = useState<string | null>(null);
  // EVM transaction waiting for the second click
  const [preview, setPreview] = useState<EvmPreview | null>(null);
  // 2 request
  const [payee, setPayee] = useState('');
  const [amountStr, setAmountStr] = useState(GATE_USDT);
  const [runNo, setRunNo] = useState('1');
  const [reqErr, setReqErr] = useState('');
  const [request, setRequest] = useState<Request | null>(saved?.request ?? null);
  const [resumeLink, setResumeLink] = useState('');
  const [resumeErr, setResumeErr] = useState('');
  // 3 wallet
  const [detected, setDetected] = useState<boolean | null>(null);
  const [conn, setConn] = useState<{ transparent: string; shielded: string } | null>(null);
  const [balance, setBalance] = useState<unknown>(null);
  const [balanceErr, setBalanceErr] = useState('');
  /** R4: the wallet said that this page is no longer connected; cleared by the next connection. */
  const [walletGone, setWalletGone] = useState(false);
  const [walletErr, setWalletErr] = useState('');
  const [link, setLink] = useState<RefundAddressAssessment | null>(null);
  const [linkAck, setLinkAck] = useState(false);
  /** The address the acknowledgement above was made for: it goes when another account is connected. */
  const linkedTo = useRef('');
  const [manualRefund, setManualRefund] = useState('');
  // 4/5 quote
  const [ack, setAck] = useState(false);
  const [dry, setDry] = useState<DryQuote | null>(null);
  const [real, setReal] = useState<RealQuote | null>(restoredReal);
  const [realRaw, setRealRaw] = useState<QuoteResponse | null>(null);
  const [quoteErr, setQuoteErr] = useState('');
  const [quoteBusy, setQuoteBusy] = useState(false);
  // 6 pay
  const [pre, setPre] = useState<(Preflight & { amountInZat: bigint }) | null>(null);
  const [preAck, setPreAck] = useState(false);
  const [routeSeen, setRouteSeen] = useState('');
  const [payConfirm, setPayConfirm] = useState(false);
  const [staleAck, setStaleAck] = useState(false);
  const [txid, setTxid] = useState(saved?.txid ?? '');
  const [txidAt, setTxidAt] = useState<number | null>(saved?.txidAt ?? null);
  const [txidSource, setTxidSource] = useState<TxidSource | null>(saved?.txidSource ?? null);
  const [manualTx, setManualTx] = useState('');
  const [payErr, setPayErr] = useState('');
  const [paying, setPaying] = useState(false);
  /** When the wallet was asked to pay, on the clock of the page. */
  const [askedPay, setAskedPay] = useState(0);
  const sendingRef = useRef(false);
  /** X5: a quote, real or indicative, is being requested. Set in the same tick as the press, before any state. */
  const quotingRef = useRef(false);
  // 7 track
  const [timeline, setTimeline] = useState<TimelineRow[]>([]);
  const [latest, setLatest] = useState<StatusResponse | null>(null);
  const [trackNote, setTrackNote] = useState('');
  /** The route answered with a record that cannot be read; cleared by the next record that can. */
  const [recordProblem, setRecordProblem] = useState('');
  const [tracking, setTracking] = useState(!!saved?.txid);
  const [bal, setBal] = useState<bigint | null>(null);
  const [successAt, setSuccessAt] = useState<number | null>(saved?.successAt ?? null);
  // 8 settle
  const [settleTx, setSettleTx] = useState<Hex | null>(saved?.settleTx ?? null);
  const [settleEvents, setSettleEvents] = useState<unknown[]>([]);
  const [settleErr, setSettleErr] = useState('');
  const [settleBusy, setSettleBusy] = useState(false);
  const [record, setRecord] = useState<{ record: SettlementRecord; history: SettlementHistory } | null>(null);
  const [recordErr, setRecordErr] = useState('');
  // 9 verify
  const [ver, setVer] = useState<VerifyResult | null>(null);
  const [verErr, setVerErr] = useState('');
  const [verBusy, setVerBusy] = useState(false);
  const [critNote, setCritNote] = useState('');

  // The saved address stands in only for a run without a quote on screen that was sent, locked or restored from a link.
  const depositAddr = real?.ok.depositAddress ?? (saved && (saved.resumed || saved.txid || savedLocked) ? saved.depositAddress : null);
  // Redraw every second while a request is waiting to be paid, so that the time left, the age of the quote and the time
  // the wallet has been asked for stay current.
  useEffect(() => {
    if (!request || txid) return;
    const h = setInterval(rerender, 1000);
    return () => clearInterval(h);
  }, [request, txid, rerender]);

  // Keep the run across reloads. A tab writes only when the user changed something in it (opening a tab writes
  // nothing), and never over a run that another tab has changed. Removing the run is only done by the discard button.
  const storedFp = useRef(fingerprint(loaded.raw));
  const viewFp = useRef<string | null | undefined>(undefined);
  useLayoutEffect(() => {
    const view = request ? { resumed, request, real, depositAddress: depositAddr, txid, txidSource, txidAt, successAt, settleTx } : null;
    const fp = view ? fingerprint(toJson(view)) : null;
    if (viewFp.current === undefined) {
      viewFp.current = fp;
      return;
    }
    if (!view || fp === viewFp.current) return;
    viewFp.current = fp;
    const cur = loadRun(mock);
    if (cur.state === 'unreadable') {
      setStoreErr(`the stored run is unreadable (${cur.why}); it is not overwritten`);
      return;
    }
    if (fingerprint(cur.raw) !== storedFp.current) {
      // Another tab wrote in between. A transaction id is still recorded unless that would replace another run.
      const keepTxid = !!view.txid && (cur.state === 'none' || (cur.run.request.id === view.request.id && !cur.run.txid));
      if (!keepTxid) {
        setStale(true);
        return;
      }
    }
    const files = new Set([...(cur.state === 'ok' && cur.run.request.id === view.request.id ? cur.run.evidenceFiles : []), ...(log.file ? [log.file] : [])]);
    try {
      saveRun(mock, { savedAt: new Date().toISOString(), ...view, evidenceFiles: [...files] });
      storedFp.current = fp;
      setStoreErr('');
    } catch (e) {
      setStoreErr(`the run cannot be stored in this browser (${msg(e)}); quoting and paying are off`);
    }
    rerender();
  }, [mock, resumed, request, real, depositAddr, txid, txidSource, txidAt, successAt, settleTx]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (request && log.file) addEvidenceFile(mock, request.id, log.file);
  }, [mock, request, log.file]);
  // A saved request must still belong to the deployment file: the invoice address, the invoice id and the reference
  // hash are all recomputed from the stored terms and the pinned factory (W3; the send lock of an invoice is keyed by its id).
  const requestMatches = useMemo(() => !!request && !!dep && requestMatchesDeployment(request, { factory: dep.factory, vaultImplementation: dep.implementation }), [request, dep]);

  // EVM wallet choice (EIP-6963).
  useEffect(() => watchWallets(setWallets), []);
  const evmChoice = chooseWallet(wallets, pickedWallet, (globalThis as { ethereum?: Eip1193 }).ethereum);
  const evmReady = evmChoice.state !== 'choose' && (env.evm.simulated || evmChoice.provider !== null);
  useEffect(() => setPreview(null), [evmChoice.label]);
  const picker = <WalletPicker choice={evmChoice} wallets={wallets} picked={pickedWallet} simulated={env.evm.simulated} onPick={setPickedWallet} />;

  const L = (step: number, event: string, data?: unknown) => log.add(step, event, data);

  /**
   * W1: called right after the entry of an action that asks a wallet, or asks the route for a real quote. The action
   * goes on only when that entry is in a written evidence file. Such an action is the operator's act however the press
   * reached the page, so the log is armed here, as in pay(). False when the write failed or no file exists: the notice
   * with "Write again" is shown at the action, and the caller returns without sending anything.
   */
  async function entryWritten(at: WriteStop['at'], step: number, notSentEvent: string): Promise<boolean> {
    waitFor(at, 'file');
    log.arm(true);
    await log.written();
    waitFor(at);
    if (log.inFile) {
      setWriteStop((w) => (w?.at === at ? null : w));
      return true;
    }
    setWriteStop({ at, why: log.lastError ?? 'nothing was written' });
    // Kept with the log, so that a later file does not read as if the action had gone out.
    L(step, notSentEvent, { reason: 'the evidence file could not be written' });
    return false;
  }
  /** "Write again": one more entry, which posts the whole log of this page load. The notice goes when it is in a file. */
  async function writeAgain() {
    log.arm();
    L(0, 'evidence.retry');
    await log.written();
    if (log.inFile) setWriteStop(null);
  }
  const notWritten = (at: WriteStop['at']) => (writeStop?.at === at ? <NotWritten why={writeStop.why} onRetry={() => void writeAgain()} /> : null);

  // Step 1: load the deployment file and check the chain.
  const checkDeployment = useCallback(async () => {
    setDepCheck({ state: 'checking', detail: 'reading the deployment file' });
    try {
      const r = await fetch('/__gate/deployment', { headers: { 'x-gate': '1' } });
      const j = (await r.json()) as { source: string; data: Record<string, unknown>; predicted: Record<string, unknown> };
      if (!r.ok) throw new PageError('deployment endpoint failed');
      const d = j.data;
      const factory = getAddress(String(d.factory));
      const implementation = getAddress(String(d.vaultImplementation ?? d.implementation));
      // The factory address follows from the deployer, the salt and the init code hash of the committed prediction.
      const p = j.predicted;
      const deployer = getAddress(String(p.deployer));
      const derived = getCreate2Address({ from: deployer, salt: String(p.salt) as Hex, bytecodeHash: String(p.initCodeHash) as Hex });
      const wrong = deployer !== CREATE2_DEPLOYER ? 'the deployer is not the deterministic deployer of the library' : String(p.salt) !== FACTORY_DEPLOY_SALT ? 'the salt is not the factory salt of the library' : derived !== factory ? `the address recomputed from deployer, salt and init code hash is ${derived}` : null;
      const dd: Deployment = {
        source: j.source,
        factory,
        implementation,
        initCodeHash: String(p.initCodeHash) as Hex,
        salt: String(p.salt) as Hex,
        deployer,
        pinned: j.source === '56.json' ? { transactionHash: String(d.transactionHash ?? ''), blockNumber: Number(d.blockNumber ?? 0) } : null,
        recomputed: wrong ?? 'factory address recomputed from deployer, salt and init code hash of predicted.json: same',
      };
      setDep(dd);
      if (implementationAddress(factory) !== implementation) {
        setDepCheck({ state: 'mismatch', detail: 'implementation in the file is not the address derived from the factory' });
        return;
      }
      if (wrong) {
        setDepCheck({ state: 'mismatch', detail: wrong });
        return;
      }
      if (env.mock) (env as MockEnv).setImplementation(implementation);
      const badChain = await chainIdProblem(env.chain);
      if (badChain) {
        setDepCheck({ state: 'error', detail: badChain });
        return;
      }
      const code = await hasCode(env.chain, factory);
      if (!code) {
        setDepCheck({ state: 'absent', detail: 'no code at the factory address on BNB Chain' });
        L(1, 'deployment.check', { source: dd.source, factory, implementation, onChain: false });
        return;
      }
      const onChainImpl = (await env.chain.readContract({ address: factory, abi: invoiceFactoryAbi, functionName: 'vaultImplementation' })) as Address;
      const same = getAddress(onChainImpl) === implementation;
      // The factory has code: no deployment transaction is waited for any more. R7: while 56.json does not exist, the
      // hash this browser holds is still needed for it, and the note stays until the file is written.
      const sent = same && !env.mock && !dd.pinned ? loadDeploySent(false).hash : null;
      if (!sent) setDepSent(null);
      if (dd.pinned) setPinPending(null);
      setDepCheck(
        same
          ? { state: 'deployed', detail: `factory has code; vaultImplementation() = ${onChainImpl}` }
          : { state: 'mismatch', detail: `vaultImplementation() on chain is ${onChainImpl}, file says ${implementation}` },
      );
      L(1, 'deployment.check', { source: dd.source, factory, implementation, onChain: true, onChainImplementation: onChainImpl, match: same });
      if (sent && (await pinDeployment(sent, dd))) await checkDeployment();
    } catch (e) {
      setDepCheck({ state: 'error', detail: msg(e) });
    }
  }, [env]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    void checkDeployment();
  }, [checkDeployment]);
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      // A change of the send locks in another tab stops this tab too: a lock released there must not make a quote
      // shown here payable.
      if (e.key === null || e.key === lockKey(mock) || (e.key === runKey(mock) && fingerprint(e.newValue) !== storedFp.current)) setStale(true);
      // W4: a deployment transaction sent (or its note removed) in another tab shows here at once.
      if (e.key === null || e.key === deploySentKey(mock)) {
        const note = syncDeployNote();
        if (note.hash) setPreview((p) => (p?.kind === 'deploy' ? null : p));
        // X1: the note goes away when the factory has code or the transaction is over: the chain is read again.
        else if (!note.unreadable) void checkDeployment();
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [mock, syncDeployNote, checkDeployment]);

  const restored = useRef(false);
  useEffect(() => {
    if (!dep || !saved || restored.current) return;
    restored.current = true;
    const r = saved.request;
    if (env.mock) (env as MockEnv).bind({ terms: r.terms, factory: dep.factory, implementation: dep.implementation, invoice: r.invoice, refHash: r.refHash, invoiceId: r.id });
  }, [dep]); // eslint-disable-line react-hooks/exhaustive-deps

  // Step 3: detect the wallet.
  useEffect(() => {
    let live = true;
    env.wallet.detect().then(
      (ok) => {
        if (live) {
          setDetected(ok);
          L(3, 'wallet.detect', { found: ok, walletReportedVersion: remoteValue(env.wallet.extensionVersion) });
        }
      },
      () => live && setDetected(false),
    );
    env.wallet.on?.('chainChanged', rerender);
    env.wallet.on?.('accountChanged', () => walletEvent.current('account'));
    env.wallet.on?.('disconnect', () => walletEvent.current('disconnect'));
    return () => {
      live = false;
    };
  }, [env]); // eslint-disable-line react-hooks/exhaustive-deps

  const deployed = depCheck.state === 'deployed';

  async function loadInitCode() {
    if (!dep) return;
    try {
      const r = await fetch('/__gate/initcode', { headers: { 'x-gate': '1' } });
      const j = (await r.json()) as { initCode: string };
      const code = (j.initCode.startsWith('0x') ? j.initCode : `0x${j.initCode}`) as Hex;
      const h = keccak256(code);
      const ok = dep.initCodeHash !== null && h === dep.initCodeHash;
      setInitCode({ ok, detail: `keccak256(init code) = ${h}; predicted.json initCodeHash = ${dep.initCodeHash ?? 'missing'}`, data: ok ? code : null });
    } catch (e) {
      setInitCode({ ok: false, detail: msg(e), data: null });
    }
  }
  useEffect(() => {
    if (dep && depCheck.state === 'absent' && dep.initCodeHash) void loadInitCode();
  }, [dep, depCheck.state]); // eslint-disable-line react-hooks/exhaustive-deps

  // Show the transaction first; the wallet prompt opens on the second click.
  async function prepareEvm(kind: 'deploy' | 'settle') {
    const fail = kind === 'deploy' ? setDepMsg : setSettleErr;
    fail('');
    try {
      let to: Address;
      let data: Hex;
      if (kind === 'deploy') {
        if (!initCode?.data || !dep?.salt || !dep.deployer) throw new PageError('the init code is not checked against predicted.json');
        // W4: another tab may have sent the deployment since this one was opened.
        const note = syncDeployNote();
        if (note.hash || note.unreadable) throw new PageError('a deployment transaction was already sent from this browser, or its stored note cannot be read: nothing is prepared');
        to = dep.deployer;
        data = concat([dep.salt, initCode.data]);
      } else {
        if (!request || !requestMatches || !dep) throw new PageError('no request that matches the deployment file');
        to = dep.factory;
        data = encodeFunctionData({ abi: invoiceFactoryAbi, functionName: 'settle', args: [toContractTerms(request.terms)] });
      }
      if (!evmReady) throw new PageError(evmChoice.label);
      const account = await env.evm.prepare(evmChoice.provider);
      const walletLabel = env.evm.simulated && !evmChoice.provider ? `simulated wallet (${evmChoice.label})` : evmChoice.label;
      setPreview({ kind, account, to, data, provider: evmChoice.provider, walletLabel });
    } catch (e) {
      fail(msg(e));
    }
  }

  /**
   * Ask the endpoint to write 56.json; it reads the transaction from the node itself. True when the file exists now.
   * Called after a confirmed deployment, by "Try to write 56.json again", and (R7) once by a check that finds the factory
   * while this browser still holds the hash of the deployment.
   */
  async function pinDeployment(hash: Hex, d: Deployment): Promise<boolean> {
    if (mock) {
      setDepMsg(`SIMULATED deployment ${hash}: a simulation never writes 56.json`);
      return false;
    }
    if (pinning.current) return false;
    pinning.current = true;
    setPinBusy(true);
    try {
      return await askForPin(hash, d);
    } finally {
      pinning.current = false;
      setPinBusy(false);
    }
  }
  async function askForPin(hash: Hex, d: Deployment): Promise<boolean> {
    setPinPending(hash);
    // X7: the entries of the transaction hash and the receipt come first. When that write fails the pin is asked all
    // the same: the hash must not get lost.
    await log.written();
    let why = '';
    for (let i = 0; i < 3; i++) {
      let r: Response;
      let j: { file?: string; error?: string };
      try {
        r = await fetch('/__gate/deployment', {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-gate': '1' },
          body: toJson({ simulated: mock, chainId: 56, factory: d.factory, implementation: d.implementation, transactionHash: hash }),
        });
        j = (await r.json()) as typeof j;
      } catch (e) {
        // No answer that can be read. It ends in the message below; the deployment itself is confirmed.
        why = msg(e);
        break;
      }
      if (r.ok) {
        setPinPending(null);
        setDepSent(null);
        setDepMsg(`deployed (${hash}); wrote ${j.file}`);
        return true;
      }
      if (r.status === 409) {
        // Another tab, or an earlier request without an answer, has written it.
        setPinPending(null);
        setDepSent(null);
        setDepMsg(`deployed (${hash}); 56.json already exists`);
        return true;
      }
      why = j.error ?? `HTTP ${r.status}`;
      if (r.status !== 422) break;
      await sleep(3000);
    }
    L(1, 'deploy.pin.refused', { hash, reason: why });
    setDepMsg(`deployed (${hash}) but 56.json was not written: ${why}`);
    return false;
  }
  async function followDeploy(hash: Hex) {
    if (!dep) return;
    setDepBusy(true);
    setDepMsg(`sent ${hash}; waiting for the receipt`);
    try {
      const rc = await confirmTx((a) => env.chain.waitForTransactionReceipt(a), hash);
      L(1, 'deploy.receipt', { sent: hash, hash: remoteValue(rc.transactionHash), block: rc.blockNumber });
      // A lagging node of the load balancer may not show the code yet.
      let code = false;
      for (let i = 0; i < 10 && !(code = await hasCode(env.chain, dep.factory)); i++) await sleep(2000);
      if (!code) {
        setDepMsg(`confirmed ${remoteText(rc.transactionHash)}, but the RPC shows no code at the factory yet: press Re-check`);
        return;
      }
      setDepSent(null);
      await pinDeployment(rc.transactionHash, dep);
      await checkDeployment();
    } catch (e) {
      // Cancelled, replaced or reverted: the transaction sent did not deploy the factory. It is not recorded as the
      // deployment (no 56.json), and the button comes back. A timeout keeps the note.
      if (e instanceof TxFailed && e.over) setDepSent(null);
      setDepMsg(msg(e));
      L(1, 'deploy.unconfirmed', { sent: hash, over: e instanceof TxFailed && e.over });
    } finally {
      setDepBusy(false);
    }
  }
  /** The operator states, after looking at the wallet, that the sent transaction was cancelled or dropped. */
  function forgetDeploy() {
    if (
      !window.confirm(
        `Forget the deployment transaction ${depSent ?? '(unreadable note)'}? Do this only after the wallet history shows that it was cancelled, replaced or dropped. What a wrong answer costs: if the first transaction is still on its way, a second deployment sent now fails and costs its gas, nothing else.`,
      )
    )
      return;
    L(1, 'deploy.note.cleared', { hash: depSent, by: 'operator' });
    setDepSent(null);
    setDepMsg('');
  }
  const deployLockName = `gate.deploy.${mock ? 'mock' : 'real'}`;
  async function deployWithWallet(p: EvmPreview) {
    if (!dep || depSent !== null || depNoteErr) return;
    setDepBusy(true);
    setDepMsg('');
    let following = false;
    let asked = false;
    try {
      L(1, 'deploy.send', { to: p.to, from: p.account, dataBytes: (p.data.length - 2) / 2, salt: dep.salt, initCodeHash: dep.initCodeHash });
      // W1: the wallet is asked only after this entry is in a written file.
      if (!(await entryWritten('deploy', 1, 'deploy.not-sent'))) return;
      // W4: one tab at a time is at the wallet with a deployment, and the stored note is read again immediately before
      // the transaction is handed to the wallet: a tab that was open before another one sent stops here.
      // X1: the last step before the wallet is asked reads the code at the factory: the note is gone once a deployment
      // is confirmed, and this tab may not know of it.
      const out = await navigator.locks.request(deployLockName, { ifAvailable: true }, async (held): Promise<{ hash: Hex } | { stop: string; recheck?: boolean }> => {
        if (!held) return { stop: 'another tab of this page is at the wallet with the deployment transaction' };
        const note = syncDeployNote();
        if (note.hash) return { stop: `a deployment transaction was already sent from this browser (${note.hash})` };
        if (note.unreadable) return { stop: 'the stored note about a sent deployment transaction cannot be read' };
        waitFor('deploy', 'check');
        try {
          if (await hasCode(env.chain, dep.factory)) return { stop: 'the factory already has code on BNB Chain', recheck: true };
        } catch (e) {
          return { stop: `BNB Chain could not be read (${msg(e)})` };
        }
        waitFor('deploy', 'wallet');
        const hash = await env.evm.send(p, p.provider, () => (asked = true));
        setDepSent(hash); // stored before the lock is released
        return { hash };
      });
      waitFor('deploy');
      setPreview(null);
      if ('stop' in out) {
        setDepMsg(`Nothing was sent: ${out.stop}.`);
        L(1, 'deploy.not-sent', { reason: out.stop });
        if (out.recheck) await checkDeployment();
        return;
      }
      L(1, 'deploy.txhash', { hash: out.hash });
      following = true;
      await followDeploy(out.hash);
    } catch (e) {
      // A new try starts with a new preview, and the file says how this one ended.
      setPreview(null);
      setDepMsg(asked ? evmAskedText(e) : `failed: ${msg(e)}`);
      L(1, 'deploy.error', { ...evmErrorKind(e), walletAsked: asked });
    } finally {
      waitFor('deploy');
      // followDeploy ends the busy state itself.
      if (!following) setDepBusy(false);
    }
  }

  // Step 2: create the request.
  async function createRequest() {
    setReqErr('');
    try {
      if (!dep) throw new PageError('deployment not loaded');
      const cur = loadRun(mock);
      if (cur.state === 'unreadable') throw new PageError('stored data is unreadable: discard it first (top of the page)');
      if (stale || fingerprint(cur.raw) !== storedFp.current) {
        setStale(true);
        throw new PageError('this run changed in another tab: reload the page');
      }
      if (getAddress(payee) !== payee) throw new PageError(`payee is not an EIP-55 checksummed address; checksummed form: ${getAddress(payee)}`);
      const n = Number(amountStr);
      if (!(n > 0) || n > MAX_USDT) throw new PageError(`amount must be greater than 0 and at most ${MAX_USDT} USDT`);
      if (!/^\d+(\.\d{1,6})?$/.test(amountStr)) throw new PageError('amount: decimal with at most 6 places');
      if (!/^\d{1,4}$/.test(runNo)) throw new PageError('run number: 1 to 4 digits');
      const sanctioned = await isSanctioned(env.chain, payee as Address);
      if (sanctioned) throw new PageError('the sanctions oracle flags this payee; refusing');
      const salt = `0x${Array.from(crypto.getRandomValues(new Uint8Array(32)), (x) => x.toString(16).padStart(2, '0')).join('')}` as Hex;
      const terms: Terms = {
        chainId: 56,
        token: USDT_BNB,
        payee: payee as Address,
        amount: parseUnits(amountStr, 18),
        expiry: BigInt(Math.floor(env.now() / 1000) + 2 * 60 * 60),
        reference: `G1 run ${runNo}`,
        salt,
      };
      validateTerms(terms);
      const ctx = { factory: dep.factory, vaultImplementation: dep.implementation };
      const id = deriveInvoiceId(terms, dep.factory);
      const invoice = deriveInvoiceAddress(terms, ctx);
      const rh = deriveRefHash(terms);
      const payLink = encodePayLink(ORIGIN, terms);
      decodePayLink(payLink, ctx);
      if (env.mock) (env as MockEnv).bind({ terms, factory: dep.factory, implementation: dep.implementation, invoice, refHash: rh, invoiceId: id });
      setRequest({ terms, refHash: rh, id, invoice, payLink });
      L(2, 'request.created', { terms, refHash: rh, invoiceId: id, invoiceAddress: invoice, payLink, sanctionsOracle: 'not flagged', factory: dep.factory, vaultImplementation: dep.implementation });
    } catch (e) {
      setReqErr(msg(e));
    }
  }
  // Discarding reloads the page, so that nothing of the old run is left in memory. Whether something may have been
  // sent is read from the stored run and locks, which may be newer than what this tab shows.
  async function discardRun() {
    const cur = loadRun(mock);
    const stored = cur.state === 'ok' ? cur.run : null;
    const locks = readLocks(mock);
    const deposits = [depositAddr, stored?.depositAddress ?? null].filter((d): d is string => !!d);
    const ids = [request?.id, stored?.request.id].filter((i): i is Hex => !!i);
    const anyTxid = txid || stored?.txid || '';
    const asked = locks.unreadable !== null || deposits.some((d) => locks.locks[d]) || ids.some((i) => locks.locks[invoiceLockKey(i)]);
    const run = async () => {
      if (anyTxid || asked || cur.state === 'unreadable') {
        const text = anyTxid
          ? `A payment was sent for this run (transaction id ${anyTxid}). Discard it anyway? Copy the receipt link and keep the evidence files first.`
          : `The wallet may have sent a payment to ${deposits[0] ?? 'the deposit address of this run'} and this page has no transaction id. ${DISCARD_ONLY} Check the route for that address first. A new request gets a new deposit address: paying it can be a second payment. Discard anyway?`;
        if (!window.confirm(text)) return;
      }
      const depositAddress = stored?.depositAddress ?? depositAddr;
      L(2, 'run.discarded', { depositAddress, zcashTxid: anyTxid || null });
      await log.written();
      saveDiscarded(mock, { depositAddress, invoiceId: ids.at(-1) ?? null, zcashTxid: anyTxid || null, walletWasAsked: asked || !!anyTxid, evidenceFiles: stored?.evidenceFiles ?? [], at: new Date().toISOString() });
      clearRun(mock);
      location.reload();
    };
    // Not while any tab is waiting for the wallet for this invoice.
    const id = stored?.request.id ?? request?.id;
    if (!id) return run();
    await navigator.locks.request(payLockName(id), { ifAvailable: true }, async (held) => {
      if (!held) window.alert('A tab of this page is waiting for the wallet for this run. Finish there first.');
      else await run();
    });
  }
  const payLockName = (invoiceId: string) => `gate.pay.${mock ? 'mock' : 'real'}.${invoiceId}`;
  function discardStored() {
    if (!window.confirm('Discard the stored data that cannot be read? A payment may have been sent for it: copy the raw text on this page first.')) return;
    L(0, 'run.unreadable.discarded');
    discardUnreadable(mock);
    location.reload();
  }

  async function resumeFromLink() {
    setResumeErr('');
    try {
      if (!dep) throw new PageError('deployment not loaded');
      const factoryOpts = { factory: dep.factory, vaultImplementation: dep.implementation };
      const data = decodeReceiptLink(resumeLink.trim(), factoryOpts);
      const cur = loadRun(mock); // the run stored now, which may be newer than the one restored at load
      if (cur.state === 'unreadable') throw new PageError('stored data is unreadable: discard it first');
      const current = cur.state === 'ok' ? cur.run : null;
      if (current && current.depositAddress === data.depositAddress && current.txid === data.zcashTxid) throw new PageError('this payment is already the run on this page');
      const invoice = deriveInvoiceAddress(data.terms, factoryOpts);
      let route: StatusResponse | null = null;
      try {
        route = await env.route.status(data.depositAddress);
      } catch (e) {
        if (!window.confirm(`The route record could not be read (${msg(e)}), so the link cannot be compared with it. Restore anyway?`)) return;
      }
      const q = route?.quoteResponse;
      if (q && (q.quote.depositAddress !== data.depositAddress || String(q.quoteRequest.recipient).toLowerCase() !== invoice.toLowerCase())) {
        throw new PageError('the route record of this deposit address is for another invoice; the link does not match the pinned factory');
      }
      if (current && !window.confirm('Replace the run now on this page? Its send lock is kept.')) return;
      const request: Request = { terms: data.terms, refHash: deriveRefHash(data.terms), id: deriveInvoiceId(data.terms, dep.factory), invoice, payLink: encodePayLink(ORIGIN, data.terms) };
      const run: SavedRun = { savedAt: new Date().toISOString(), resumed: true, request, real: null, depositAddress: data.depositAddress, txid: data.zcashTxid, txidSource: 'link', txidAt: null, successAt: null, settleTx: null, evidenceFiles: log.file ? [log.file] : [] };
      saveRun(mock, run);
      location.reload();
    } catch (e) {
      setResumeErr(msg(e));
    }
  }

  // Step 3: connect.
  const netOk = !!conn && env.wallet.chainId === 'zcash:mainnet' && isMainnetTransparentAddress(conn.transparent) && /^(u1|zs1)/.test(conn.shielded);
  async function checkLinkability(transparent: string) {
    setLink(null);
    if (linkedTo.current !== transparent) setLinkAck(false);
    linkedTo.current = transparent;
    const a = await env.linkability(transparent);
    setLink(a);
    L(3, 'wallet.linkability', { outcome: a.outcome, txCount: a.txCount, source: a.source, asked: a.answers.map((x) => ({ source: x.source, outcome: x.outcome })) });
  }
  async function connectWallet() {
    setWalletErr('');
    try {
      const c = (await env.wallet.connect()) as { transparent?: string; shielded?: string };
      const t = env.wallet.transparentAddress ?? c.transparent ?? '';
      const s = env.wallet.shieldedAddress ?? c.shielded ?? '';
      setConn({ transparent: t, shielded: s });
      setWalletGone(false);
      // Not waited for: a wallet that is syncing answers late or with an error, and neither ends the connection.
      void readWalletBalance(t);
      const ok = env.wallet.chainId === 'zcash:mainnet' && isMainnetTransparentAddress(t) && /^(u1|zs1)/.test(s);
      // Balances and the shielded address are shown on screen only: nothing that reveals them goes into the evidence file.
      // What the wallet reports is cut and written out; a mainnet address passes unchanged.
      L(3, 'wallet.connected', { chainId: remoteValue(env.wallet.chainId), transparent: remoteValue(t), ...addressKind(s), mainnet: ok, walletReportedVersion: remoteValue(env.wallet.extensionVersion) });
      if (ok) await checkLinkability(t);
      else setLink(null);
    } catch (e) {
      setWalletErr(msg(e));
    }
  }
  async function readWalletBalance(transparent: string) {
    setBalanceErr('');
    let b: unknown = null;
    let err = '';
    try {
      b = await env.wallet.getBalance();
    } catch (e) {
      err = `The balance could not be read (${msg(e)}). The wallet may still be syncing: wait, then press Refresh.`;
    }
    // An answer for an account that is no longer connected is dropped.
    if (env.wallet.transparentAddress !== transparent) return;
    setBalance(b);
    setBalanceErr(err);
  }
  // The wallet changed its account or disconnected: what the page shows about it is read again.
  const walletEvent = useRef<(kind: 'account' | 'disconnect') => void>(() => {});
  walletEvent.current = (kind) => {
    const t = env.wallet.transparentAddress;
    const s = env.wallet.shieldedAddress;
    L(3, `wallet.${kind}`, { transparent: remoteValue(t) });
    setBalance(null);
    setBalanceErr('');
    const gone = kind === 'disconnect' || !t || !s;
    setWalletGone(gone);
    if (gone) {
      setConn(null);
      setLink(null);
      return;
    }
    setConn({ transparent: t, shielded: s });
    void checkLinkability(t).catch((e) => setWalletErr(msg(e)));
  };

  const refundTo = netOk && conn ? conn.transparent : manualRefund.trim();
  const lockState = readLocks(mock);
  const locked = !!request && isLocked(mock, request.id, depositAddr) && (!!depositAddr || !lockState.unreadable);
  const askedAt = (depositAddr && lockState.locks[depositAddr]) || (request && lockState.locks[invoiceLockKey(request.id)]) || null;
  const unreadable = loaded.state === 'unreadable' || lockState.unreadable !== null;

  /** What the stored run and locks say against acting for this request now; null when nothing. Read on every call. */
  function storedConflict(deposit: string | null): string | null {
    if (stale) return 'this run changed in another tab: reload the page';
    const cur = loadRun(mock);
    if (cur.state === 'unreadable') return 'the stored run is unreadable';
    if (fingerprint(cur.raw) !== storedFp.current) return 'this run changed in another tab: reload the page';
    if (!request || cur.state !== 'ok' || cur.run.request.id !== request.id) return storeErr || 'this request is not stored in this browser: reload the page';
    if (cur.run.txid) return 'a transaction id is already stored for this invoice';
    if (deposit && cur.run.depositAddress !== deposit) return 'the stored run holds another deposit address: reload the page';
    if (readLocks(mock).unreadable) return 'the stored send locks are unreadable: treated as locked';
    // The outcome of that request is not known here. The operator is sent to the three steps, never to "start over".
    if (isLocked(mock, request.id, deposit ?? cur.run.depositAddress)) return UNCLEAR;
    return null;
  }

  const blockersDry: string[] = [];
  if (resumed) blockersDry.push('nothing: this run was restored from a receipt link, so quoting and paying are off');
  if (stale) blockersDry.push('a reload: this run changed in another tab');
  if (depCheck.state === 'mismatch') blockersDry.push(MISMATCH);
  if (!request) blockersDry.push('create the request (step 2)');
  else if (dep && !requestMatches) blockersDry.push(NO_MATCH);
  if (!ack) blockersDry.push('accept the terms (step 4)');
  // R8: named before the quote, by the rule that Pay uses. A run that was sent, or restored from a link, needs no quote.
  const late = request && !resumed && !txid ? requestTimeProblem(request.terms.expiry, env.now()) : null;
  const PASSED = 'a new request: the deadline of this one has passed';
  // While the outcome of Pay is unclear the three steps are the only thing to do, also after the deadline.
  if (late === 'passed') blockersDry.push(locked ? UNCLEAR : PASSED);
  if (!isMainnetTransparentAddress(refundTo)) blockersDry.push('a mainnet transparent refund address (connect the wallet, or type one for an indicative quote)');
  const blockersReal: string[] = [];
  if (resumed) blockersReal.push('restored from a receipt link');
  if (!request) blockersReal.push('create the request (step 2)');
  else if (dep && !requestMatches) blockersReal.push(NO_MATCH);
  if (!ack) blockersReal.push('accept the terms (step 4)');
  if (depCheck.state === 'mismatch') blockersReal.push(MISMATCH);
  else if (!deployed) blockersReal.push('the factory is not confirmed on chain (step 1)');
  if (late) blockersReal.push(late === 'passed' ? PASSED : `a new request: less than ${MIN_SEND_MARGIN_MS / 60_000} minutes are left before the deadline of this one`);
  if (!netOk) blockersReal.push('Noir Wallet connected on Zcash mainnet (step 3)');
  if (!dry) blockersReal.push('an indicative quote first: it bounds the real one at 110%');
  else if (dry.skewMs !== null && Math.abs(dry.skewMs) > CLOCK_BLOCK_MS) blockersReal.push('a correct clock on this computer (see the note under the indicative quote)');
  if (log.lastError) blockersReal.push(NOT_WRITTEN);
  if (txid) blockersReal.push('a payment was already sent for this run');
  else {
    const conflict = request ? storedConflict(depositAddr) : stale ? 'this run changed in another tab: reload the page' : null;
    // While the outcome of Pay is unclear this is the only reason shown: none of the others may read as "start over".
    if (conflict === UNCLEAR) blockersReal.length = 0;
    if (conflict) blockersReal.push(conflict);
  }

  async function quote(isDry: boolean) {
    if (!request || !dep || sendingRef.current || quotingRef.current) return;
    quotingRef.current = true;
    setQuoteErr('');
    setQuoteBusy(true);
    try {
      if (!isDry && blockersReal.length) throw new PageError(`blocked: ${blockersReal.join('; ')}`);
      if (isDry && blockersDry.length) throw new PageError(`blocked: ${blockersDry.join('; ')}`);
      const pinned = { factory: dep.factory, vaultImplementation: dep.implementation };
      const req = buildQuoteRequest({ terms: request.terms, ...pinned, refundTo, dry: isDry, now: env.now() });
      L(5, isDry ? 'quote.dry.request' : 'quote.real.request', req);
      // W1: a real quote makes the route create a deposit address, so its request is in a written file first. A dry
      // quote is not held back.
      if (!isDry && !(await entryWritten('quote', 5, 'quote.real.not-requested'))) return;
      if (!isDry) {
        setReal(null);
        setRealRaw(null);
        setPre(null);
        setPreAck(false);
        setPayConfirm(false);
        setStaleAck(false);
        setRouteSeen('');
        setPayErr('');
      }
      const res = await env.route.quote(req);
      L(5, isDry ? 'quote.dry.response' : 'quote.real.response', distilQuote(req, res));
      const skewMs = clockSkewMs(res.timestamp, env.now());
      const ctx = { terms: request.terms, ...pinned, now: env.now() };
      const ok = validateQuoteResponse(req, res, isDry ? ctx : { ...ctx, indicativeAmountIn: dry?.amountInZat });
      if (isDry) setDry({ req, res, amountInZat: ok.amountInZat, amountInFormatted: ok.amountInFormatted, skewMs });
      else {
        // Another tab may have paid while the route was answering.
        const conflict = storedConflict(null);
        if (conflict) throw new PageError(`the quote is not used: ${conflict}`);
        setReal({ req, ok, at: env.now(), indicativeZat: dry?.amountInZat ?? 0n, skewMs });
        setRealRaw(res);
      }
      L(5, isDry ? 'quote.dry.validated' : 'quote.real.validated', { depositAddress: ok.depositAddress, amountInZat: ok.amountInZat, amountInFormatted: ok.amountInFormatted, clockDifferenceMs: skewMs });
    } catch (e) {
      setQuoteErr(quoteErrorText(e));
      L(5, 'quote.error', { dry: isDry, error: routeError(e) });
    } finally {
      quotingRef.current = false;
      setQuoteBusy(false);
    }
  }

  // The amount is always formatted here from the integer, never taken from a stored or received string.
  const walletArgs = real?.ok.depositAddress ? { to: real.ok.depositAddress, amount: formatZatoshi(real.ok.amountInZat), fundingSource: 'shielded' as const } : null;
  const capExceeded = !!real && overCap(real.ok.amountInZat);
  // A pre-flight counts only for the amount it was made for.
  const preCurrent = !!pre && !!real && pre.amountInZat === real.ok.amountInZat;
  const preOk = preCurrent && (pre.state === 'sufficient' || (pre.state === 'unreadable' && preAck));
  const timeLeft = real ? sendTimeLeft(real.req.deadline, real.ok.quoteDeadline, env.now()) : 0;
  const quoteAge = real ? env.now() - real.at : 0;
  const stale10 = quoteAge > STALE_QUOTE_MS;

  /** Why Pay is off; empty when it may be pressed. pay() evaluates the same list again, from storage. */
  function payBlockers(): string[] {
    if (!real || !walletArgs || !request) return ['no validated real quote'];
    const out: string[] = [];
    if (resumed) out.push('restored from a receipt link');
    if (txid) out.push('a transaction id already exists');
    else {
      const conflict = storedConflict(walletArgs.to);
      // The outcome of Pay is unclear: the three steps are the only thing to do, so no other reason is listed.
      if (conflict === UNCLEAR) return [UNCLEAR];
      if (conflict) out.push(conflict);
    }
    // SPEC section 6, step 6: a quote restored from storage is shown only. Paying needs a quote validated in this page load.
    if (real === restoredReal) out.push(RESTORED);
    if (dep && !requestMatches) out.push(NO_MATCH);
    else if (!deployed) out.push('the factory is not confirmed for this request (step 1)');
    if (!netOk || env.wallet.chainId !== 'zcash:mainnet' || !env.wallet.transparentAddress) out.push('connect Noir Wallet on Zcash mainnet (step 3)');
    else if (real.req.refundTo !== env.wallet.transparentAddress) out.push('the quote refunds to another address than the connected wallet; create a new quote');
    const wrong = realQuoteProblem({ req: real.req, depositAddress: real.ok.depositAddress }, { invoice: request.invoice, amount: request.terms.amount, expiry: request.terms.expiry, token: request.terms.token });
    if (wrong) out.push(`${wrong}; create a new quote`);
    if (!ack) out.push('accept the terms (step 4)');
    if (overCap(real.ok.amountInZat)) out.push(`amount above the per-run cap of ${MAX_ZAT_PER_RUN} zatoshi`);
    const left = sendTimeLeft(real.req.deadline, real.ok.quoteDeadline, env.now());
    if (left < MIN_SEND_MARGIN_MS) out.push(`only ${minutes(Math.max(left, 0))} left before the deadline; at least ${MIN_SEND_MARGIN_MS / 60_000} min are needed: create a new request and quote`);
    if (real.skewMs !== null && Math.abs(real.skewMs) > CLOCK_BLOCK_MS) out.push('the clock of this computer differs from the route by more than 5 minutes; set it and create a new quote');
    if (!pre) out.push('run the pre-flight and get a pass');
    else if (!preOk) out.push(pre.state === 'unreadable' ? 'the wallet’s maximum could not be read: acknowledge it under the pre-flight' : 'run the pre-flight and get a pass (the wallet’s maximum is below the amount)');
    if (netOk && link === null) out.push('the linkability check has not finished');
    if (link?.outcome === 'COULD_NOT_CHECK' && !linkAck) out.push('acknowledge that the linkability check could not be made (step 3)');
    if (log.lastError) out.push(NOT_WRITTEN);
    if (!payConfirm) out.push('tick the confirmation');
    if (env.now() - real.at > STALE_QUOTE_MS && !staleAck) out.push('tick the old-quote box');
    return out;
  }

  async function preflight() {
    if (quotingRef.current || !walletArgs || !real || real === restoredReal) return;
    setPayErr('');
    setPreAck(false);
    let answer: unknown;
    try {
      answer = await env.wallet.getMaxTransfer({ to: walletArgs.to, fundingSource: 'shielded' });
    } catch (e) {
      setPayErr(`pre-flight: the wallet did not give its maximum (${msg(e)}). If the wallet is locked, unlock it. If it is syncing, wait. If step 3 shows the button Connect Noir Wallet, press it. Then run the pre-flight again.`);
      L(6, 'preflight.error', errorKind(e));
    }
    const p = readPreflight(answer, real.ok.amountInZat);
    setPre({ ...p, amountInZat: real.ok.amountInZat });
    // Never the value: only whether it covers the amount, its type, and the fee when it is a plain amount.
    L(6, 'preflight', { to: walletArgs.to, fundingSource: 'shielded', sufficient: p.state === 'unreadable' ? 'unreadable' : p.state === 'sufficient', answerType: p.answerType, fee: p.fee });
  }

  /** The wallet is called from here only, while this tab holds the lock of the invoice. */
  async function sendOnce(args: NonNullable<typeof walletArgs>, id: Hex, refund: string) {
    waitFor('pay', 'check');
    // The adapter caches addresses; ask the wallet again. R4: a locked wallet, or one that revoked this page, answers null.
    if (env.wallet.getAccounts) {
      let fresh: { transparent?: string } | null = null;
      let failed: ReturnType<typeof errorKind> | null = null;
      try {
        fresh = await env.wallet.getAccounts();
      } catch (e) {
        failed = errorKind(e);
      }
      if (!fresh) {
        setPayErr(WALLET_SILENT);
        L(6, 'pay.not-sent', failed ? { reason: 'the accounts of the wallet could not be read', error: failed } : { reason: 'the wallet is locked or no longer connected to this page' });
        return;
      }
      if (fresh.transparent !== refund) {
        setPayErr('The wallet now reports another account than the one of this quote. Nothing was sent. Press Refresh in step 3 and create a new quote.');
        L(6, 'pay.not-sent', { reason: 'account changed' });
        return;
      }
    }
    L(6, 'pay.send', { walletArgs: args });
    // The wallet is called only after this entry is in the file: a failed write, or no write at all, stops here.
    if (!(await entryWritten('pay', 6, 'pay.not-sent'))) return;
    const why = payBlockers();
    if (why.length > 0) {
      setPayErr(`Nothing was sent: ${why.join('; ')}.`);
      L(6, 'pay.not-sent', { reason: 'blocked at the moment of sending' });
      return;
    }
    const keys = [args.to, invoiceLockKey(id)];
    // Stored before the wallet is called, so that a reload or another tab cannot send a second time.
    try {
      setLocks(mock, keys, true, env.now());
    } catch (e) {
      setPayErr(`The send lock could not be stored (${msg(e)}), so the wallet was not called. Nothing was sent.`);
      L(6, 'pay.not-sent', { reason: 'the send lock could not be stored' });
      return;
    }
    // The text about the open wallet window appears only now: the lock is stored and the wallet is asked.
    setAskedPay(env.now());
    waitFor('pay', 'wallet');
    let t: string | null;
    try {
      const answer: unknown = await env.wallet.signAndSendTransaction(args);
      t = txidFromAnswer(answer);
      if (!t) throw new PageError(`the wallet returned something that is not a transaction id: ${remoteText(answer)}`);
    } catch (e) {
      // R2: the only place that releases the send locks of a payment, and the only rule for it.
      if (releasesSendLock(e, e instanceof UserRejectedError)) {
        const code = providerCode(e);
        L(6, 'pay.declined', { providerCode: code, recognisedBy: code === 4001 ? 'code' : 'text' });
        setLocks(mock, keys, false, env.now());
        setPayErr('The wallet reports that this payment was declined, or that its window closed without an answer. Nothing was sent. You can press Pay again.');
        return;
      }
      setPayErr(openOutcomeText(e));
      L(6, 'pay.error', errorKind(e));
      return;
    }
    waitFor('pay');
    L(6, 'pay.txid', { txid: t, fundingSource: 'shielded', to: args.to, amount: args.amount });
    await acceptTxid(t, 'adapter', env.now());
  }
  async function pay() {
    // Taken synchronously, before any await: a second call in the same tick stops here.
    // X5: nor while a quote is being requested, which would replace the one shown.
    if (quotingRef.current || sendingRef.current || !walletArgs || !real || !request || payBlockers().length > 0) return;
    // Pay is the operator's act however the press reached the page: from here on every entry is written.
    log.arm();
    sendingRef.current = true;
    setPaying(true);
    setPayErr('');
    try {
      // And across tabs: only one tab at a time can be at the wallet for this invoice.
      await navigator.locks.request(payLockName(request.id), { ifAvailable: true }, async (held) => {
        if (!held) setPayErr('Another tab of this page is at the wallet for this invoice. Nothing was sent from this tab.');
        else await sendOnce(walletArgs, request.id, real.req.refundTo);
      });
    } catch (e) {
      setPayErr(`${msg(e)}. Nothing further is sent from this page.`);
      L(6, 'pay.error', errorKind(e));
    } finally {
      sendingRef.current = false;
      waitFor('pay');
      setPaying(false);
    }
  }
  async function acceptTxid(t: string, source: TxidSource, sentAt: number | null) {
    setPayErr('');
    setTxid(t);
    setTxidSource(source);
    setTxidAt(sentAt);
    setTracking(true);
    if (depositAddr) {
      try {
        const r = await env.route.submitDeposit({ txHash: t, depositAddress: depositAddr });
        L(6, 'deposit.submit', distilStatus(r));
      } catch (e) {
        L(6, 'deposit.submit.error', routeError(e));
        setPayErr(`deposit/submit failed (${msg(e)}); tracking continues, the route may still pick the deposit up`);
      }
    }
  }
  /** An id typed by the operator. The time of the send lock, not of the paste, starts the 60 minute measurement. */
  function submitManualTxid() {
    if (!request || !depositAddr) return;
    const cur = loadRun(mock);
    if (stale || cur.state !== 'ok' || cur.run.request.id !== request.id || cur.run.txid || fingerprint(cur.raw) !== storedFp.current) {
      setStale(true);
      setPayErr('the stored run changed: reload the page before you enter the id');
      return;
    }
    const since = readLocks(mock).locks[depositAddr] ?? null;
    try {
      setLocks(mock, [depositAddr, invoiceLockKey(request.id)], true, env.now());
    } catch (e) {
      setPayErr(msg(e));
      return;
    }
    L(6, 'pay.txid.manual', { txid: manualTx, walletAskedAt: since });
    void acceptTxid(manualTx, 'manual', since ? Date.parse(since) : null);
  }
  async function checkRoute() {
    if (!depositAddr) return;
    setRouteSeen('asking the route ...');
    try {
      const st = await env.route.status(depositAddr);
      L(6, 'route.check', distilStatus(st));
      const o = routeHashColumn(st.swapDetails.originChainTxHashes, 'origin');
      const partly = o.unreadable.length > 0 ? ` Its list of Zcash transactions could not be read in full (${o.unreadable.join('; ')}).` : '';
      setRouteSeen(
        st.status !== 'PENDING_DEPOSIT' || o.hashes.length > 0
          ? `The route has seen a deposit for this address (state ${remoteText(st.status)}${o.hashes.length ? `, transaction ${o.hashes.join(', ')}` : ''}).${partly} Do not discard this run.`
          : o.unreadable.length > 0
            ? `The route lists something for this address that this page cannot read (state ${remoteText(st.status)}).${partly} Treat it as a deposit that was seen: do not discard this run.`
            : 'The route reports no deposit yet (state PENDING_DEPOSIT). This does not show that nothing was sent: wait and look at the wallet history again.',
      );
    } catch (e) {
      L(6, 'route.check.error', routeError(e));
      // A record that cannot be read (for example a swapDetails that is no object) is an answer of the route for this
      // address, not "nothing reported yet": the run is not to be discarded on it.
      setRouteSeen(
        e instanceof RouteError && e.code === 'BAD_RESPONSE'
          ? `The route answered for this address with a record that this page cannot read (${msg(e)}). Treat it as a deposit that was seen: do not discard this run.`
          : `The route could not be read (${msg(e)}). Nothing is known from this.`,
      );
    }
  }
  // Closing or reloading while a wallet window is open asks first: Pay, and the EVM wallet at the deployment and the
  // settle (X2).
  const askedFirst = paying || waits.deploy === 'wallet' || waits.settle === 'wallet';
  useEffect(() => {
    if (!askedFirst) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [askedFirst]);

  // Mock mode only: handles for the headless driver.
  const payRef = useRef(pay);
  payRef.current = pay;
  useEffect(() => {
    if (!env.mock) return;
    const m = env as MockEnv;
    (window as unknown as { __gateMock: unknown }).__gateMock = {
      setFault: (f: MockFault | null) => m.setFault(f),
      advanceMinutes: (n: number) => {
        m.advanceMinutes(n);
        rerender();
      },
      walletCalls: () => m.walletCalls(),
      evmCalls: () => m.evmCalls(),
      quoteCalls: () => m.quoteCalls(),
      switchAccount: () => m.switchAccount(),
      holdWallet: () => m.holdWallet(),
      releaseWallet: () => m.releaseWallet(),
      setFactoryAbsent: (absent: boolean) => m.setFactoryAbsent(absent),
      doublePay: () => {
        void payRef.current();
        void payRef.current();
      },
    };
  }, [env, rerender]);

  // Step 7: poll.
  const lastKey = useRef('');
  const stopRef = useRef(false);
  const seenOpen = useRef(false);
  const readBalance = useCallback(async () => {
    if (!request) return;
    try {
      const v = (await env.chain.readContract({ address: USDT_BNB, abi: erc20Abi, functionName: 'balanceOf', args: [request.invoice] })) as bigint;
      setBal(v);
      return v;
    } catch (e) {
      setTrackNote(`balance read failed: ${msg(e)}`);
    }
  }, [env, request]);
  const poll = useCallback(async () => {
    if (!depositAddr) return;
    try {
      const st = await env.route.status(depositAddr);
      setLatest(st);
      setRecordProblem('');
      const origin = routeHashColumn(st.swapDetails.originChainTxHashes, 'origin');
      const dest = routeHashColumn(st.swapDetails.destinationChainTxHashes, 'destination');
      const key = JSON.stringify([st.status, origin, dest]);
      if (key !== lastKey.current) {
        lastKey.current = key;
        const row = { at: utc(), status: remoteText(st.status), origin, dest };
        setTimeline((t) => [...t, row]);
        L(7, 'status.change', distilStatus(st));
      }
      if (st.status === 'SUCCESS') {
        // After a reload a first sight of SUCCESS long after the payment says nothing about how long the route took.
        setSuccessAt((at) => at ?? (seenOpen.current || (txidAt !== null && env.now() - txidAt <= TRACK_LIMIT_MS) ? env.now() : null));
      } else if (!TERMINAL.includes(st.status)) {
        seenOpen.current = true;
      }
      const b = await readBalance();
      if (TERMINAL.includes(st.status)) {
        stopRef.current = true;
        setTracking(false);
        setTrackNote(`stopped: route state ${remoteText(st.status)}`);
        L(7, 'track.stop', { reason: st.status, invoiceTokenBalance: b });
      }
    } catch (e) {
      if (e instanceof RouteError && e.code === 'BAD_RESPONSE') {
        // W7: the route answered and its record cannot be read (for example a swapDetails that is no object). That is
        // a problem of the record, never "no transaction reported yet": the table says so and nothing is concluded.
        const problem = msg(e);
        setRecordProblem(problem);
        const key = JSON.stringify(['unreadable', problem]);
        if (key !== lastKey.current) {
          lastKey.current = key;
          setTimeline((t) => [...t, { at: utc(), status: 'record cannot be read', origin: NO_HASHES, dest: NO_HASHES, problem }]);
          // Codes only: the text of the problem can name a word the route chose.
          L(7, 'status.unreadable', { observedAt: new Date().toISOString(), error: routeError(e) });
        }
      } else setTrackNote(`status read failed: ${msg(e)}`);
    }
  }, [depositAddr, env, readBalance, txidAt]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!tracking || !depositAddr) return;
    stopRef.current = false;
    const started = Date.now();
    void poll();
    const h = setInterval(() => {
      if (stopRef.current) return clearInterval(h);
      if (Date.now() - started > TRACK_LIMIT_MS) {
        stopRef.current = true;
        setTracking(false);
        setTrackNote('stopped after 60 minutes');
        L(7, 'track.stop', { reason: 'timeout 60 minutes' });
        return clearInterval(h);
      }
      void poll();
    }, env.pollMs);
    return () => clearInterval(h);
  }, [tracking, depositAddr]); // eslint-disable-line react-hooks/exhaustive-deps

  // Step 8: settle.
  // X9: from the stored terms, so only while they are the ones of the invoice address on the screen.
  const castCmd = request && requestMatches
    ? `cast send ${dep?.factory} "settle((address,address,uint256,uint64,bytes32))" "(${request.terms.token},${request.terms.payee},${request.terms.amount},${request.terms.expiry},${request.refHash})" --rpc-url ${BNB_RPC_URL} --account <your-keystore-name>`
    : '';
  // The record comes from contract storage; the event history is detail and may be incomplete.
  async function readRecord() {
    if (!request || !dep) return;
    setRecordErr('');
    try {
      const rec = await readSettlementRecord(env.chain, { factory: dep.factory, terms: request.terms });
      const t = request.terms;
      const history = await readSettlementHistory(env.chain, {
        factory: dep.factory,
        invoiceId: request.id,
        record: rec,
        expect: { payee: t.payee, token: t.token, amountDue: t.amount, expiry: t.expiry, refHash: request.refHash, vault: request.invoice },
      });
      setRecord({ record: rec, history });
      L(8, 'settlement.read', { record: rec, history });
    } catch (e) {
      setRecord(null);
      setRecordErr(msg(e));
      L(8, 'settlement.read.error', errorKind(e));
    }
  }
  useEffect(() => {
    if (requestMatches && deployed && depositAddr && txid) {
      void readRecord();
      void readBalance();
    }
  }, [requestMatches, deployed]); // eslint-disable-line react-hooks/exhaustive-deps

  async function settle(p: EvmPreview) {
    if (!request) return;
    setSettleBusy(true);
    setSettleErr('');
    let asked = false;
    let sent: Hex | null = null;
    try {
      L(8, 'settle.send', { to: p.to, from: p.account, terms: request.terms });
      // W1: the wallet is asked only after this entry is in a written file.
      if (!(await entryWritten('settle', 8, 'settle.not-sent'))) return;
      waitFor('settle', 'wallet');
      sent = await env.evm.send(p, p.provider, () => (asked = true));
      waitFor('settle');
      setPreview(null);
      setSettleTx(sent);
      L(8, 'settle.txhash', { hash: sent });
      const rc = await confirmTx((a) => env.chain.waitForTransactionReceipt(a), sent);
      setSettleTx(rc.transactionHash);
      const evs = parseEventLogs({ abi: [invoiceSettledEvent], logs: rc.logs as never[] }).map((e) => e.args);
      setSettleEvents(evs);
      L(8, 'settle.event', { sent, txHash: rc.transactionHash, block: rc.blockNumber, events: evs });
      await readRecord();
      await readBalance();
    } catch (e) {
      setPreview(null);
      setSettleErr(asked && !sent ? evmAskedText(e) : msg(e));
      // `over`: it is certain that this attempt did not settle and will not, as in deploy.unconfirmed.
      const over = sent ? e instanceof TxFailed && e.over : !asked || evmWalletCode(e) === 4001;
      L(8, 'settle.error', { ...evmErrorKind(e), walletAsked: asked, ...(sent ? { sent } : {}), over });
    } finally {
      waitFor('settle');
      setSettleBusy(false);
    }
  }

  // Step 9: verify.
  async function runVerify() {
    if (!request || !dep || !depositAddr || !txid) return;
    // The earlier verdict goes at the press: criteria added while a check runs are never those of the check before.
    setVer(null);
    setVerErr('');
    setCritNote('');
    setVerBusy(true);
    try {
      const r = await verifyReceipt(
        { terms: request.terms, depositAddress: depositAddr, zcashTxid: txid },
        { route: env.route, zcash: env.zcash, bnb: env.chain, factory: dep.factory, vaultImplementation: dep.implementation },
      );
      setVer(r);
      L(9, 'verify.result', forEvidence(r));
    } catch (e) {
      setVerErr(msg(e));
    } finally {
      setVerBusy(false);
    }
  }
  const receiptLink = request && depositAddr && txid ? encodeReceiptLink(ORIGIN, { terms: request.terms, depositAddress: depositAddr, zcashTxid: txid }) : '';

  const NOT_JUDGED = 'cannot be judged: restored from a receipt link, this page did not send it';
  async function addCriteria() {
    setCritNote('');
    L(9, 'snapshot', { criteria: crit() });
    const at = new Date(env.now()).toTimeString().slice(0, 8);
    await log.written();
    setCritNote(log.inFile ? `Criteria added to the evidence log at ${at}.` : `The criteria are not in the evidence file yet (${log.lastError ?? 'nothing was written'}): press "Write again" at the top of the page.`);
  }
  const checkOf = (id: string) => ver?.checks.find((c) => c.id === id)?.status;
  const crit = (): Array<{ n: number; text: string; s: Crit; note: string }> => {
    const c2 = shieldedCriterion(ver);
    const within = txidAt !== null && successAt !== null ? successAt - txidAt <= TRACK_LIMIT_MS : null;
    const c3 = routeCriterion(ver, within);
    const b = checkOf('bnb-transfer');
    const st = checkOf('settlement');
    const hist = ver?.settlement.history;
    const events = hist?.events.length ?? 0;
    return [
      {
        n: 1,
        text: "The wallet was asked with fundingSource 'shielded' and returned a transaction id (whether the funds were shielded is criterion 2)",
        s: resumed || !txid ? 'pending' : txidSource === 'adapter' ? 'pass' : txidSource === 'manual' ? 'fail' : 'pending',
        note: resumed
          ? NOT_JUDGED
          : !txid
            ? 'no transaction yet'
            : txidSource === 'adapter'
              ? `txid ${txid}`
              : txidSource === 'manual'
                ? 'the id was typed in: the wallet did not return it to this page'
                : 'the saved run does not record where the id came from',
      },
      { n: 2, text: 'The Zcash transaction has no transparent input, on two public sources', s: c2.s, note: c2.note },
      { n: 3, text: 'Route status SUCCESS within 60 minutes, tied to this Zcash transaction and to a transaction on BNB Chain', s: resumed ? 'pending' : c3.s, note: resumed ? NOT_JUDGED : `${c3.note}; deposit to SUCCESS as observed by this page: ${within === null ? (txidSource === 'manual' && txidAt === null ? 'not measured (the time of the send is not known)' : 'n/a') : within ? 'within 60 min' : 'over 60 min'}` },
      { n: 4, text: 'USDT reached the precomputed invoice address on BNB Chain, full amount', s: b === 'pass' ? 'pass' : b === 'fail' ? 'fail' : 'pending', note: `bnb-transfer ${b ?? 'not run'}` },
      { n: 5, text: 'settle paid the payee and emitted InvoiceSettled', s: st === 'pass' && events > 0 ? 'pass' : st === 'fail' ? 'fail' : 'pending', note: `settlement ${st ?? 'not run'}; event history ${hist ? `${hist.status}, ${events} event(s)` : 'not read'}` },
    ];
  };

  const status = latest ? remoteText(latest.status) : '';
  const hint: Record<string, string> = {
    INCOMPLETE_DEPOSIT: 'The route saw less than the quoted amount. Do not send more. See apps/gate/README.md (INCOMPLETE_DEPOSIT).',
    REFUNDED: 'The route refunded the deposit to your transparent refund address, minus fees. See apps/gate/README.md.',
    FAILED: 'The route failed. Do not retry blindly; see apps/gate/README.md.',
  };

  return (
    <main>
      <h1>Gate G1 runner</h1>
      <div className="banner">Gate G1 runner. Local tool. Real funds on Zcash mainnet and BNB Chain mainnet. You sign every transaction in your own wallets.</div>
      {mock && <div className="sim big">{SIM_LABEL} (mock mode: fake wallet, fake route, fake chain)</div>}
      {stale && (
        <div className="banner stale">
          This run changed in another tab of this browser (the stored run or its send locks). Nothing can be quoted or paid from this tab any more.{' '}
          <button onClick={() => location.reload()}>Reload</button>
        </div>
      )}
      {storeErr && <p className="err">{storeErr}</p>}
      {unreadable && (
        <div className="unreadable">
          <p className="err">Stored run unreadable{loaded.state === 'unreadable' ? `: ${loaded.why}` : ''}{lockState.unreadable ? ` (send locks: ${lockState.unreadable}; treated as locked)` : ''}. Nothing is sent from this page until it is discarded. Copy the text first and check the wallet history.</p>
          <pre>{`run:        ${loaded.raw ?? '(nothing or cannot be read)'}\nsend locks: ${lockState.raw ?? '(nothing or cannot be read)'}`}</pre>
          <button onClick={discardStored}>Discard stored data</button>
        </div>
      )}
      {saved && (
        <p className="warn">
          Restored run from {utc(new Date(saved.savedAt))}{saved.resumed ? ' (from a receipt link: track, settle and verify only)' : ''}.{' '}
          <button disabled={paying} onClick={() => void discardRun()}>
            Discard this run
          </button>
        </p>
      )}
      <div>
        <label>
          Resume from a receipt link
          <input value={resumeLink} onChange={(e) => setResumeLink(e.target.value)} size={70} placeholder=".../r#v1..." />
        </label>
        <button disabled={!resumeLink.trim() || !dep || paying || stale || unreadable} onClick={() => void resumeFromLink()}>
          Resume
        </button>
        {resumeErr && <span className="err">{resumeErr}</span>}
      </div>
      <p className="muted" id="run-line">
        Run {log.runId} | adapter {ADAPTER_VERSION} | evidence files of this run: {[...new Set([...(saved?.evidenceFiles ?? []), ...(log.file ? [log.file] : [])])].join(', ') || 'not written yet'}
        {log.held > 0 ? ` | ${log.held} entr${log.held === 1 ? 'y' : 'ies'} of this page load kept in memory: a file is written at your first click that adds an entry` : ''}
        {log.lastError ? (
          <span className="err">
            {' '}
            | evidence write error: {log.lastError} <button onClick={() => void writeAgain()}>Write again</button>
          </span>
        ) : null}
      </p>

      <Step n={1} title="Deployment check" sim={mock}>
        {dep ? (
          <pre>{`file: contracts/deployments/${dep.source}\nfactory:        ${dep.factory}\nimplementation: ${dep.implementation}${dep.pinned ? `\ndeploy tx: ${dep.pinned.transactionHash}\nblock: ${dep.pinned.blockNumber}` : ''}`}</pre>
        ) : null}
        <p>
          On chain: <Tag s={depCheck.state === 'deployed' ? 'pass' : depCheck.state === 'checking' ? 'pending' : 'fail'} /> {depCheck.state}. {depCheck.detail}
        </p>
        {dep && <p className="muted">{dep.recomputed}.</p>}
        <p className="muted">BNB Chain reads use these endpoints in this order (the next one when one fails): {env.rpcUrls.join(', ')}{mock ? ' [not called in the simulation]' : ''}.</p>
        <button onClick={() => void checkDeployment()}>Re-check</button>
        {picker}
        {depCheck.state === 'absent' && dep && (
          <div>
            <p className="warn">Not deployed. Real quotes stay disabled until the factory is on chain: funds sent to an invoice address of a factory that never exists would be stuck.</p>
            <h3>(a) With my EVM wallet (first choice)</h3>
            <pre>
              {initCode
                ? `to:    ${dep.deployer} (deterministic CREATE2 deployer)\nvalue: 0\ndata:  salt ${dep.salt} + init code (${initCode.data ? (initCode.data.length - 2) / 2 : '?'} bytes)\nchain: BNB Chain 56\ncheck: ${initCode.ok ? 'PASS' : 'FAIL'} ${initCode.detail}\nexpected result: factory ${dep.factory}, implementation ${dep.implementation}\ncost: gas only (about 1.2 million gas)`
                : 'loading init code...'}
            </pre>
            <p id="route-first" className={dry ? 'muted' : 'warn'}>
              Take an indicative quote in step 5 first (it sends nothing). If the route refuses the pair, wait and try again before you deploy or fund anything.
              {dry ? ' An indicative quote was validated in this page load.' : ' No indicative quote was validated in this page load yet.'}
            </p>
            <button disabled={!initCode?.ok || !evmReady || depBusy || depSent !== null || !!depNoteErr} onClick={() => void prepareEvm('deploy')}>
              Prepare deployment transaction{mock ? ' [simulated]' : ''}
            </button>
            {!evmReady && <span className="muted"> disabled: {evmChoice.label}</span>}
            <p className="muted">This asks the EVM wallet to connect and to switch to BNB Smart Chain. It costs nothing. The transaction is shown here before you sign it.</p>
            {depSent && !depBusy && (
              <p className="warn" id="deploy-sent">
                A deployment transaction was sent: <code>{depSent}</code>. Do not send another one. This note is kept across a reload until the factory has code or the transaction is known to be cancelled, replaced or reverted.{' '}
                <button onClick={() => void followDeploy(depSent)}>Check this transaction again</button>{' '}
                <button onClick={forgetDeploy}>The wallet shows it was cancelled or dropped: forget it</button>
              </p>
            )}
            {depNoteErr && (
              <p className="err">
                {depNoteErr}. {!depSent && <button onClick={forgetDeploy}>I checked the wallet history: remove the note</button>}
              </p>
            )}
            {preview?.kind === 'deploy' && <EvmPreviewBox p={preview} busy={depBusy} onSend={() => void deployWithWallet(preview)} onCancel={() => setPreview(null)} />}
            <h3>(b) With forge and your own encrypted keystore</h3>
            <p>Follow the section "Deployment" of contracts/README.md, then press Re-check.</p>
          </div>
        )}
        {depMsg && <p id="dep-msg">{depMsg}</p>}
        <Waits on={waits.deploy} slow=" This can take up to three minutes when BNB Chain does not answer." />
        {notWritten('deploy')}
        {pinPending && dep && !depBusy && !pinBusy && (
          <button onClick={() => void pinDeployment(pinPending, dep).then((ok) => (ok ? checkDeployment() : undefined))}>Try to write 56.json again</button>
        )}
        {depCheck.state === 'deployed' && !dep?.pinned && <p className="muted">contracts/deployments/56.json does not exist; the predicted address was verified on chain instead. Create 56.json with the deployment transaction hash and block when convenient.</p>}
      </Step>

      <Step n={2} title="Request" sim={mock}>
        <p className="warn">An invoice address is valid on BNB Chain only: funds sent to it on another network cannot be recovered.</p>
        {!request ? (
          <div className="form">
            <label>
              Payee address (EIP-55 checksummed)
              <input value={payee} onChange={(e) => setPayee(e.target.value.trim())} placeholder="0x..." size={46} />
            </label>
            <label>
              Amount (USDT; Gate G1 pays {GATE_USDT}, this page allows at most {MAX_USDT})
              <input value={amountStr} onChange={(e) => setAmountStr(e.target.value.trim())} size={8} />
            </label>
            <label>
              Run number
              <input value={runNo} onChange={(e) => setRunNo(e.target.value.trim())} size={4} />
            </label>
            <p className="muted">Reference: "G1 run {runNo}". Expiry: now + 2 hours, fixed when you press the button. Token: USDT on BNB Chain.</p>
            <button disabled={stale || unreadable} onClick={() => void createRequest()}>
              Create request
            </button>
            {reqErr && <p className="err">{reqErr}</p>}
          </div>
        ) : (
          <div>
            <pre>{`pay link:        ${encodePayLink(ORIGIN, request.terms)}\nrefHash:         ${request.refHash}\ninvoiceId:       ${request.id}\ninvoice address: ${request.invoice}\nexpiry (UTC):    ${utc(new Date(Number(request.terms.expiry) * 1000))}`}</pre>
            <Raw title="terms" v={request.terms} />
            <button disabled={paying} onClick={() => void discardRun()}>
              Discard and start a new request
            </button>
          </div>
        )}
      </Step>

      <Step n={3} title="Wallet" sim={mock}>
        {detected === null && <p>Looking for Noir Wallet...</p>}
        {detected === false && (
          <p className="warn">
            Noir Wallet was not found. Open this page in the Chrome profile in which the wallet is installed and switched on, then reload it. Official page of the wallet: <a href={NOIR_INSTALL} target="_blank" rel="noreferrer">{NOIR_INSTALL}</a>
          </p>
        )}
        {walletGone && !conn && <p className="warn" id="wallet-gone">Noir Wallet is locked or disconnected. Unlock it and press Connect Noir Wallet.</p>}
        {detected && !conn && <button onClick={() => void connectWallet()}>Connect Noir Wallet</button>}
        {walletErr && <p className="err">{walletErr}</p>}
        {conn && (
          <div>
            <pre>{`adapter chain id:   ${remoteText(env.wallet.chainId)}\ntransparent (refund address): ${remoteText(conn.transparent)}\nshielded:           ${remoteText(short(conn.shielded))} (shortened; only its kind is recorded)\nwallet version:     ${env.wallet.extensionVersion === null || env.wallet.extensionVersion === undefined ? 'not reported' : remoteText(env.wallet.extensionVersion)}`}</pre>
            {balanceErr ? <p className="warn" id="balance-error">{balanceErr}</p> : <Raw title="balances (strings from the wallet)" v={balance} remote />}
            <p>
              Network: <Tag s={netOk ? 'pass' : 'fail'} />{' '}
              {netOk ? 'Zcash mainnet' : 'NOT Zcash mainnet (chain id, t1/t3 address and u1/zs1 address are all checked). Stop: the page refuses to continue.'}
            </p>
            {netOk && link === null && <p>Linkability check on the refund address: running...</p>}
            {netOk && link?.outcome === 'NO_HISTORY_SEEN' && <p>Linkability check: no public history seen for the refund address (checked by {link.source}).</p>}
            {netOk && link?.outcome === 'HAS_HISTORY' && (
              <p className="warn">
                WARNING: the refund address already has public history{link.txCount === null ? '' : ` (${link.txCount} transaction(s))`}, seen by {link.source}. The payment will be linked to that history.
              </p>
            )}
            {netOk && link?.outcome === 'COULD_NOT_CHECK' && (
              <div>
                <p className="warn">WARNING: the linkability check could not be made. This does not mean the address has no history.</p>
                <label className="check">
                  <input type="checkbox" checked={linkAck} onChange={(e) => { setLinkAck(e.target.checked); L(3, 'wallet.linkability.ack', { accepted: e.target.checked }); }} />
                  <span>I accept that this payment may be linked to earlier public activity of the refund address.</span>
                </label>
              </div>
            )}
            {netOk && link && <Raw title="linkability answers (each service listed saw the address)" v={link} />}
            <button onClick={() => void connectWallet()}>Refresh</button>
          </div>
        )}
      </Step>

      <Step n={4} title="Terms acknowledgement" sim={mock}>
        <label className="check">
          <input type="checkbox" checked={ack} onChange={(e) => { setAck(e.target.checked); L(4, 'terms.ack', { accepted: e.target.checked }); }} />
          <span>
            I understand that transactions are irreversible; network fees apply; slippage and bridging risk exist; there is no promise of price or execution; funds may be delayed, held or refunded; I have no direct contract with the route provider; and I am not a restricted person and not in a restricted jurisdiction.
          </span>
        </label>
      </Step>

      <Step n={5} title="Quote" sim={mock}>
        {!netOk && (
          <label>
            Placeholder for an indicative quote only; a real quote always uses your wallet's own transparent address
            <input value={manualRefund} onChange={(e) => setManualRefund(e.target.value)} size={40} placeholder="t1... (empty by default)" />
          </label>
        )}
        <div className="row">
          <button disabled={quoteBusy || paying || blockersDry.length > 0} onClick={() => void quote(true)}>
            Indicative quote (dry: true)
          </button>
          <button disabled={quoteBusy || paying || blockersReal.length > 0} onClick={() => void quote(false)}>
            Create real quote (dry: false){mock ? ' [simulated]' : ''}
          </button>
        </div>
        {blockersDry.length > 0 && <p className="muted">Indicative quote needs: {blockersDry.join('; ')}.</p>}
        {blockersReal.length > 0 && <p className="muted">Real quote needs: {blockersReal.join('; ')}.</p>}
        {quoteErr && <p className="err">{quoteErr}</p>}
        <Waits on={waits.quote} asks="route" />
        {notWritten('quote')}
        {/EXPIRED|DEADLINE|AMOUNT_IN_TOO_HIGH/.test(quoteErr) && <p className="warn">Take a fresh indicative quote and look at it before you create the real one.</p>}
        {/DRY_DEPOSIT_ADDRESS/.test(quoteErr) && <p className="warn">The route answered an indicative request with a deposit address. No address from that answer is shown or used, and nothing was sent. Take a fresh indicative quote.</p>}
        {/VIRTUAL_CHAIN_RECIPIENT|VIRTUAL_CHAIN_REFUND_RECIPIENT|CUSTOM_RECIPIENT_MSG/.test(quoteErr) && <p className="warn">The route's answer names routing that this page never asks for. The quote is not used, and nothing was sent.</p>}
        {dry && (
          <div>
            <h3>Indicative quote (validated)</h3>
            <pre>{`ZEC to pay: ${dry.amountInFormatted} (${dry.amountInZat} zatoshi)\ndeadline: ${dry.req.deadline}\ndeposit address: none (dry)`}</pre>
            <ClockNote skewMs={dry.skewMs} />
            <Raw title="request" v={dry.req} />
            <Raw title="response (on screen only, not stored)" v={dry.res} remote />
          </div>
        )}
        {real && (
          <div>
            <h3>{real === restoredReal ? 'Quote of this run, restored from this browser: for display only, it cannot be paid again' : 'Real quote (validated by @zecpay/core)'}</h3>
            <pre>{`deposit address: ${real.ok.depositAddress}\nZEC to pay:      ${real.ok.amountInFormatted} (${real.ok.amountInZat} zatoshi)\nindicative was:  ${real.indicativeZat} zatoshi (the real quote may be at most 110% of it)\ndeadline:        ${real.req.deadline}\nquote deadline:  ${real.ok.quoteDeadline ?? 'none'}\nrecipient (invoice address): ${real.req.recipient}`}</pre>
            <ClockNote skewMs={real.skewMs} />
            <Raw title="request" v={real.req} />
            {realRaw ? <Raw title="response (on screen only, not stored)" v={realRaw} remote /> : <p className="muted">The raw response is not kept across a reload.</p>}
          </div>
        )}
      </Step>

      <Step n={6} title="Pay" sim={mock}>
        {!walletArgs || !real ? (
          <p className="muted">{resumed ? 'Off: this run was restored from a receipt link.' : saved?.real && !restoredReal ? 'The quote saved before the reload is not used again: create a new one (step 5).' : 'Needs a validated real quote (step 5).'}</p>
        ) : (
          <div>
            <p>
              Amount at risk in this step: {walletArgs.amount} ZEC (cap 0.01 ZEC = {String(MAX_ZAT_PER_RUN)} zatoshi) {capExceeded && <span className="err">ABOVE CAP: refusing</span>}
            </p>
            <p>Exactly this is passed to signAndSendTransaction (amount string "{walletArgs.amount}"):</p>
            <pre id="wallet-args">{toJson(walletArgs)}</pre>
            {!txid && !locked && (
              <p>
                Time left before the deadline: <b>{minutes(Math.max(timeLeft, 0))}</b> (at least {MIN_SEND_MARGIN_MS / 60_000} min needed). Quote age: {minutes(Math.max(quoteAge, 0))}.
              </p>
            )}
            <button onClick={() => void preflight()} disabled={!!txid || locked || paying || quoteBusy || stale || real === restoredReal}>
              Pre-flight: getMaxTransfer (shielded)
            </button>
            {real === restoredReal && !txid && !locked && <span className="muted"> Pre-flight is off: {RESTORED}.</span>}
            {pre && (
              <p>
                max {pre.maxShown} (on screen only), fee {pre.feeShown}: <Tag s={pre.state === 'sufficient' ? 'pass' : 'fail'} />
              </p>
            )}
            {pre?.state === 'unreadable' && !txid && !locked && (
              <div>
                <p className="warn">The wallet's maximum could not be read (answer: {pre.answerType}). The page cannot tell whether your shielded balance covers the amount and the fee.</p>
                <label className="check">
                  <input type="checkbox" checked={preAck} onChange={(e) => { setPreAck(e.target.checked); L(6, 'preflight.ack', { accepted: e.target.checked }); }} />
                  <span>The wallet's maximum could not be read; I checked my shielded balance myself.</span>
                </label>
              </div>
            )}
            <label className="check">
              <input type="checkbox" checked={payConfirm} onChange={(e) => setPayConfirm(e.target.checked)} />
              <span>
                I will send {walletArgs.amount} ZEC from my shielded balance to {walletArgs.to} and I know this cannot be undone.
              </span>
            </label>
            {stale10 && !txid && !locked && (
              <div>
                <p className="warn">This quote is more than {STALE_QUOTE_MS / 60_000} minutes old. The price may have moved, and a stale quote is more likely to be refunded.</p>
                <label className="check">
                  <input type="checkbox" checked={staleAck} onChange={(e) => setStaleAck(e.target.checked)} />
                  <span>Send with this old quote anyway.</span>
                </label>
              </div>
            )}
            {!txid && !locked && !paying && (
              <p className="warn" id="side-panel">
                Close the side panel of Noir Wallet first, or switch Sidebar off in the wallet's menu. Version 2.3.0 can confirm this payment only in a window of its own.
              </p>
            )}
            {!txid && !locked && !paying && real !== restoredReal && (
              <p className="muted" id="first-decline">
                At your first Pay, decline once in the wallet on purpose before you approve. The page should then say that nothing was sent and that you can press Pay again. If a box with steps appears instead, follow it.
              </p>
            )}
            <button id="pay" disabled={paying || quoteBusy || payBlockers().length > 0} onClick={() => void pay()}>
              Pay from shielded funds
            </button>
            {!txid && !paying && payBlockers().length > 0 && <p className="muted">Pay is off: {payBlockers().join('; ')}.</p>}
          </div>
        )}
        {payErr && <p className="err">{payErr}</p>}
        {notWritten('pay')}
        {waits.pay !== 'wallet' && <Waits on={waits.pay} />}
        {waits.pay === 'wallet' && (
          <div className="warn" id="pay-wait">
            <p>
              Waiting for the wallet ({clock(env.now() - askedPay)}). Answer in the wallet window within 2 minutes: after that it closes by itself and counts as declined. After you approve, building the payment can take a few minutes. The wallet stops answering this page 5 minutes after the request. Do not close or reload this page.
            </p>
            <p>If the wallet offers only Retry, close its side panel. That declines the payment, and nothing is sent. Then press Pay again.</p>
            {env.now() - askedPay >= ANSWER_OVERDUE_MS && <p>The wallet should have answered by now. Reload this page: the send lock is kept, and the steps for an unclear outcome appear here.</p>}
          </div>
        )}
        {locked && !txid && !paying && !!depositAddr && (
          <div id="unclear" className="warn">
            <p>The wallet was asked to pay this deposit address and this page has no transaction id. Do not send again. Do these in order:</p>
            <ol>
              <li>
                Open Activity in Noir Wallet and let the wallet finish syncing. An entry marked Pending, Submitted or Confirming means that the payment may be on its way or has gone out: wait, and do not discard this run. Wait at least {UNCLEAR_WAIT_MS / 60_000} minutes after the attempt{askedAt ? ` (made at ${new Date(askedAt).toTimeString().slice(0, 5)} on the clock of this computer, ${utc(new Date(askedAt))})` : ''} before you conclude that nothing was sent.{' '}
                <button onClick={() => void checkRoute()}>Check the route for this deposit address</button>
              </li>
              <li>If Activity shows a transaction id for this payment, or the route shows one, paste it below.</li>
              <li>{DISCARD_ONLY} Then start a new request (new deposit address).</li>
            </ol>
            <p id="decline-note">
              If you declined in the wallet yourself and this box appeared all the same, the wallet gave an answer that this page does not know. After your own decline, with nothing new in Activity and an unchanged shielded balance, you can discard this run at once.
            </p>
            {routeSeen && <p id="route-seen">{routeSeen}</p>}
          </div>
        )}
        {!txid && !!depositAddr && !resumed && (
          <p>
            <label>
              Wallet shows the transaction but this page has no id? Paste it:{' '}
              <input value={manualTx} onChange={(e) => setManualTx(e.target.value.trim().toLowerCase())} size={64} />
            </label>{' '}
            <button disabled={paying || stale || !/^[0-9a-f]{64}$/.test(manualTx)} onClick={submitManualTxid}>
              Use this id
            </button>
          </p>
        )}
        {txid && (
          <div>
            <p>
              Zcash transaction id: <code>{txid}</code>{' '}
              {!mock && (
                <a href={zecExplorer(txid)} target="_blank" rel="noreferrer">
                  explorer
                </a>
              )}
            </p>
            {txidSource === 'manual' && <p className="muted">This id was entered by hand; the wallet returned none to this page.</p>}
            <p>Receipt link (reconstructs the state from public data):</p>
            <pre id="receipt-link">{receiptLink}</pre>
          </div>
        )}
      </Step>

      <Step n={7} title="Track" sim={mock}>
        {!depositAddr ? (
          <p className="muted">Starts after the payment.</p>
        ) : (
          <div>
            <p>
              Route status: <b>{recordProblem ? 'the record cannot be read' : status || 'not read yet'}</b>
              {recordProblem && status ? ` (last readable state: ${status})` : ''} {tracking ? `(polling every ${env.pollMs / 1000} s, stops at SUCCESS, REFUNDED, FAILED or after 60 minutes)` : ''}
            </p>
            {hint[status] && <p className="warn">{hint[status]}</p>}
            {trackNote && <p className="muted">{trackNote}</p>}
            {recordProblem && (
              <p className="warn" id="record-problem">
                The route answered for this deposit address with a record that cannot be read ({recordProblem}). Nothing is concluded from it, and it is not "no transaction reported yet": do not discard this run. Poll again later; verify says "Not verifiable" while it lasts.
              </p>
            )}
            {latest && <Raw title={`latest ${recordProblem ? 'readable ' : ''}status response (on screen only, not stored)`} v={latest} remote />}
            <button onClick={() => void poll()} disabled={!depositAddr}>
              Poll now
            </button>{' '}
            {!tracking && txid && !TERMINAL.includes(status) && <button onClick={() => setTracking(true)}>Resume polling</button>}
            <table>
              <thead>
                <tr>
                  <th>UTC</th>
                  <th>Status</th>
                  <th>Origin (Zcash)</th>
                  <th>Destination (BNB Chain)</th>
                </tr>
              </thead>
              <tbody>
                {timeline.map((r, i) => (
                  <tr key={i}>
                    <td>{r.at}</td>
                    <td>{r.status}</td>
                    {r.problem ? (
                      <td colSpan={2} className="warn">
                        cannot be read: {r.problem}
                      </td>
                    ) : (
                      <>
                        <HashCell c={r.origin} link={mock ? null : zecExplorer} none={r.status === 'SUCCESS' ? 'none listed (see criterion 3)' : undefined} />
                        <HashCell c={r.dest} link={mock ? null : destinationLink} odd="without 0x: it can be the Zcash transaction that paid a surplus back" />
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
            <p>
              USDT at the invoice address {request?.invoice}: <b>{bal === null ? 'not read' : formatUnits(bal, 18)}</b> <button onClick={() => void readBalance()}>Read</button>
            </p>
          </div>
        )}
      </Step>

      <Step n={8} title="Settle" sim={mock}>
        {bal === null || bal === 0n ? (
          settleEvents.length === 0 && <p className="muted">Waits until the invoice address holds USDT.</p>
        ) : (
          <p>The invoice address holds {formatUnits(bal, 18)} USDT. Anyone may call settle; it sends the funds to the payee in the terms.</p>
        )}
        {request && (
          <div>
            {picker}
            <button disabled={!evmReady || settleBusy || !bal || !deployed || !requestMatches} onClick={() => void prepareEvm('settle')}>
              Prepare settle transaction{mock ? ' [simulated]' : ''}
            </button>
            {!evmReady && <span className="muted"> disabled: {evmChoice.label}</span>}
            {dep && !requestMatches && <span className="muted"> disabled: {NO_MATCH}</span>}
            {preview?.kind === 'settle' && <EvmPreviewBox p={preview} busy={settleBusy} onSend={() => void settle(preview)} onCancel={() => setPreview(null)} />}
            {castCmd && (
              <>
                <p>Equivalent command:</p>
                <pre>{castCmd}</pre>
              </>
            )}
            {settleErr && <p className="err">{settleErr}</p>}
            <Waits on={waits.settle} />
            {notWritten('settle')}
            {settleTx && <p>Settle transaction: {mock ? <code>{settleTx}</code> : <a href={bscTx(settleTx)} target="_blank" rel="noreferrer">{settleTx}</a>}</p>}
            {settleEvents.length > 0 && <Raw title="InvoiceSettled (from the settle receipt)" v={settleEvents} />}
            <h3>Settlement record (contract storage)</h3>
            <button disabled={!deployed || !requestMatches} onClick={() => void readRecord()}>
              Read record and history
            </button>
            {recordErr && <p className="err">{recordErr}</p>}
            {record && (
              <div>
                <p>
                  totalPaid {formatUnits(record.record.totalPaid, 18)} of {formatUnits(request.terms.amount, 18)} USDT in {String(record.record.settlements)} settlement(s). Event history: <b>{record.history.status}</b>
                  {record.history.reason ? ` (${record.history.reason})` : ''}
                </p>
                <Raw title="record: invoices(id) and statusOf(terms)" v={record.record} />
                <Raw title="history: InvoiceSettled, block by block" v={record.history} />
              </div>
            )}
          </div>
        )}
      </Step>

      <Step n={9} title="Verify" sim={mock}>
        <button disabled={!txid || !request || verBusy} onClick={() => void runVerify()}>
          Run verifyReceipt (Zcash sources: {env.zcash.map((z) => z.name).join(', ')})
        </button>
        {verBusy && <p id="verify-busy">Asking the public sources. This can take a minute. If nothing appears within five minutes, reload this page and press the button again: the run is kept.</p>}
        {verErr && <p className="err">{verErr}</p>}
        {ver && (
          <div>
            <p>
              Verdict: <b>{ver.verdict.label}</b> {ver.verdict.reason ? `(${ver.verdict.reason})` : ''}
            </p>
            <p>
              Code: <code>{ver.verdict.code}</code> | flags: <code>{ver.verdict.flags.join(', ') || 'none'}</code>
            </p>
            <p className="muted">{ver.trust.statement}</p>
            <table>
              <thead>
                <tr>
                  <th>Check</th>
                  <th>Status</th>
                  <th>Actual</th>
                </tr>
              </thead>
              <tbody>
                {ver.checks.map((c) => (
                  <tr key={c.id}>
                    <td>{c.id}</td>
                    <td>
                      <Tag s={c.status} />
                    </td>
                    <td>{c.actual}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Raw title="full verify result" v={ver} />
          </div>
        )}
        <h3>Gate G1 criteria for this payment</h3>
        <table>
          <tbody>
            {crit().map((c) => (
              <tr key={c.n}>
                <td>{c.n}</td>
                <td>{c.text}</td>
                <td>
                  <Tag s={c.s} />
                </td>
                <td>{c.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <p>Node check with every Zcash source, lightwalletd included:</p>
        <pre>{receiptLink ? `pnpm --filter gate verify -- "${receiptLink}"` : 'available after the payment'}</pre>
        <button disabled={verBusy} onClick={() => void addCriteria()}>Add criteria to the evidence log</button>
        {critNote && <p id="criteria-added">{critNote}</p>}
      </Step>
    </main>
  );
}
