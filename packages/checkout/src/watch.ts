// What the shop's server says about a payment, and when it is asked. Without a page, so that a test can run through hours.
import type { PaymentState } from './button.ts';

/** Null: no answer came. */
export type Answer = { state: PaymentState; expired: boolean } | null;

const STATES: readonly unknown[] = ['open', 'part', 'arrived', 'paid', 'overpaid', 'unread'] satisfies PaymentState[];

/** Anything but one of the six words with a truth value says nothing about the payment. */
export function readAnswer(value: unknown): NonNullable<Answer> {
  const { state, expired } = (value ?? {}) as { state?: unknown; expired?: unknown };
  return STATES.includes(state) && typeof expired === 'boolean' ? { state: state as PaymentState, expired } : { state: 'unread', expired: false };
}

const MOST_BYTES = 1000;

/** Asks the shop, and only the shop: no other origin, no detour over a redirect. */
export async function askStatus(url: string, signal: AbortSignal): Promise<Answer> {
  const r = await fetch(url, { signal, mode: 'same-origin', redirect: 'error', cache: 'no-store', headers: { accept: 'application/json' } });
  if (!r.ok) return null;
  const reader = r.body!.pipeThrough(new TextDecoderStream()).getReader();
  let text = '';
  for (let part = await reader.read(); !part.done && text.length <= MOST_BYTES; part = await reader.read()) text += part.value;
  void reader.cancel().catch(() => {});
  try {
    return readAnswer(text.length > MOST_BYTES ? null : JSON.parse(text));
  } catch {
    return readAnswer(null);
  }
}

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const LIMIT = 20 * SECOND;
const LONGEST = 180 * MINUTE;
const pause = (since: number): number => (since < 2 * MINUTE ? 5 : since < 15 * MINUTE ? 15 : 60) * SECOND;

/** What a timer of a browser can wait for. */
const FAR = 2 ** 31;

/**
 * Asks when told to, and goes on by itself until the payment is settled: often after a press, or while the state is one that
 * somebody waits in, and every minute before that; more slowly with time, never while the page is hidden, and not for ever.
 */
export class Watch {
  readonly #question: (signal: AbortSignal) => Promise<Answer>;
  readonly #tell: (answer: Answer, stopped: boolean) => void;
  readonly #visible: () => boolean;
  /** When the time to pay is over, in milliseconds. */
  readonly #expiry: number;
  #answer: Answer | undefined;
  #pressed = false;
  #since = Date.now();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #running: AbortController | null = null;
  #ended = false;

  constructor(question: (signal: AbortSignal) => Promise<Answer>, tell: (answer: Answer, stopped: boolean) => void, visible: () => boolean, expiry: number) {
    this.#question = question;
    this.#tell = tell;
    this.#visible = visible;
    this.#expiry = expiry;
  }

  get #settled(): boolean {
    return this.#answer?.state === 'paid' || this.#answer?.state === 'overpaid';
  }

  /** One question, unless one is on its way or there is nothing left to ask. */
  ask(): void {
    clearTimeout(this.#timer);
    if (this.#running || this.#ended || this.#settled) return;
    const running = (this.#running = new AbortController());
    const limit = setTimeout(() => running.abort(), LIMIT);
    const over = new Promise<null>((done) => running.signal.addEventListener('abort', () => done(null)));
    void Promise.race([this.#question(running.signal), over])
      .catch(() => null)
      .then((answer) => {
        clearTimeout(limit);
        this.#running = null;
        if (this.#ended) return;
        this.#answer = answer;
        this.#plan();
      });
  }

  #plan(): void {
    clearTimeout(this.#timer);
    const since = Date.now() - this.#since;
    const isOpen = this.#answer?.state === 'open';
    const stopped = !this.#settled && since >= LONGEST;
    this.#tell(this.#answer ?? null, stopped);
    if (this.#settled || !this.#visible()) return;
    // The way to pay goes away when the time is over, and not up to a minute later.
    const left = isOpen ? this.#expiry - Date.now() + SECOND : 0;
    const wait = Math.min(stopped ? FAR : isOpen && !this.#pressed ? MINUTE : pause(since), left > 0 ? left : FAR);
    if (wait < FAR) this.#timer = setTimeout(() => this.ask(), wait);
  }

  /** The buyer has opened the payment page. */
  press(): void {
    this.#pressed = true;
    this.#since = Date.now();
    if (!this.#running && this.#answer !== undefined) this.#plan();
  }

  /** The buyer wants to know now. */
  again(): void {
    this.#since = Date.now();
    this.ask();
  }

  hidden(): void {
    clearTimeout(this.#timer);
  }

  end(): void {
    this.#ended = true;
    clearTimeout(this.#timer);
    this.#running?.abort();
  }
}
