// Evidence log: public data only. Posted to the local dev-server endpoint, which writes evidence/g1/[sim-]run-<UTC>.json.
import { browserName } from './guards';

export const ADAPTER_PACKAGE = '@rhea-finance/zcash-wallet-adapter';
export const ADAPTER_VERSION = '0.2.13';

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
    this.flush();
  }

  /** Resolves when every entry added so far has been posted (or has failed). */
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
        const r = await fetch('/__gate/evidence', { method: 'POST', headers: { 'content-type': 'application/json', 'x-gate': '1' }, body });
        const j = (await r.json()) as { file?: string; error?: string };
        if (!r.ok) throw new Error(j.error ?? `HTTP ${r.status}`);
        this.file = j.file ?? null;
        this.lastError = null;
      } catch (e) {
        this.lastError = e instanceof Error ? e.message : String(e);
      }
      this.onChange();
    });
  }
}
