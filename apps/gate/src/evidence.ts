// Evidence log: public data only. Posted to the local dev-server endpoint, which writes evidence/g1/[sim-]run-<UTC>.json.
// Nothing is posted before the operator's first click: a page that is only looked at leaves no file. The one exception
// is a page load that restores a run in which the wallet was asked (a transaction id or a send lock): it writes from
// the start, because what such a page sees while the operator only watches belongs to a real run.
import { browserName } from './guards';

export const ADAPTER_PACKAGE = '@rhea-finance/zcash-wallet-adapter';
export const ADAPTER_VERSION = '0.2.13';

/** A post to the evidence endpoint that has no answer after this time is a failed write. */
export const WRITE_LIMIT_MS = 10_000;

export const toJson = (v: unknown): string => JSON.stringify(v, (_k, x) => (typeof x === 'bigint' ? x.toString() : x), 2);

/** UTC second plus a random suffix: two page loads in the same second still write two files. */
export function newRunId(d = new Date()): string {
  const random = Array.from(crypto.getRandomValues(new Uint8Array(4)), (x) => x.toString(16).padStart(2, '0')).join('');
  return `${d.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z')}-${random}`;
}

export interface LogEntry {
  at: string;
  step: number;
  event: string;
  data?: unknown;
}

export class EvidenceLog {
  readonly runId = newRunId();
  private entries: LogEntry[] = [];
  private header: Record<string, unknown>;
  private chain: Promise<void> = Promise.resolve();
  file: string | null = null;
  lastError: string | null = null;
  onChange: () => void = () => {};
  /** False until the operator's first click (or the load of a run in which the wallet was asked). Until then entries are kept in memory only. */
  private armed = false;

  constructor(readonly simulated: boolean, walletVersion: () => string | null) {
    this.header = {
      tool: 'gate-g1',
      mode: simulated ? 'simulation' : 'real',
      startedAt: new Date().toISOString(),
      adapter: { package: ADAPTER_PACKAGE, version: ADAPTER_VERSION },
      browser: browserName(navigator.userAgent),
    };
    this.walletVersion = walletVersion;
  }
  private walletVersion: () => string | null;

  add(step: number, event: string, data?: unknown): void {
    this.entries.push({ at: new Date().toISOString(), step, event, ...(data === undefined ? {} : { data }) });
    if (this.armed) this.flush();
    else queueMicrotask(() => this.onChange());
  }

  /**
   * The operator clicked something. Nothing is written by this alone: the next entry is posted together with every
   * entry that was added before the click.
   * With `writeNow` the entries held so far are posted at once: used when the page load itself belongs to a run in
   * which the wallet was asked.
   */
  arm(writeNow = false): void {
    const held = !this.armed && this.entries.length > 0;
    this.armed = true;
    if (writeNow && held) this.flush();
  }

  /** True when the newest entry is in a written file: armed, no failed write, and a file name from the endpoint. */
  get inFile(): boolean {
    return this.armed && this.lastError === null && this.file !== null;
  }

  /** Entries that wait in memory for the first click; 0 once the operator has clicked. */
  get held(): number {
    return this.armed ? 0 : this.entries.length;
  }

  /** Resolves when every entry added so far has been posted (or has failed, which includes no answer in time). */
  written(): Promise<void> {
    return this.chain;
  }

  snapshot(): Record<string, unknown> {
    return { ...this.header, simulated: this.simulated, walletReportedVersion: this.walletVersion(), entries: this.entries };
  }

  private flush(): void {
    const body = toJson({ runId: this.runId, simulated: this.simulated, log: this.snapshot() });
    this.chain = this.chain.then(async () => {
      try {
        const r = await fetch('/__gate/evidence', { method: 'POST', headers: { 'content-type': 'application/json', 'x-gate': '1' }, body, signal: AbortSignal.timeout(WRITE_LIMIT_MS) });
        const j = (await r.json()) as { file?: string; error?: string };
        if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
        this.file = j.file ?? null;
        this.lastError = null;
      } catch (e) {
        this.lastError = e instanceof Error ? (e.name === 'TimeoutError' ? `no answer within ${WRITE_LIMIT_MS / 1000} s` : e.message) : String(e);
      }
      this.onChange();
    });
  }
}
