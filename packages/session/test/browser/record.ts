// What goes over the wire and what comes back, in a form that can be compared: for the tests that hold the clients of
// viem to what they have always sent and answered.
import { BaseError } from 'viem';
import { vi } from 'vitest';

/** One error with everything a reader of it can use, down to its first cause. The version of viem is no part of that. */
export function errorSeen(e: unknown): unknown {
  if (!(e instanceof Error)) return { thrown: e };
  const x = e as Error & { code?: unknown; data?: unknown; shortMessage?: unknown; details?: unknown; status?: unknown };
  const message = x.message.replace(/viem@[\d.]+/, 'viem');
  return { name: x.name, viem: x instanceof BaseError, message, short: x.shortMessage, details: x.details, code: x.code, data: x.data, status: x.status, ...(x.cause === undefined ? {} : { cause: errorSeen(x.cause) }) };
}
/** The same in one line for each error of the chain. */
export function errorLines(e: unknown): string[] {
  if (!(e instanceof Error)) return [`thrown: ${String(e)}`];
  const x = e as Error & { code?: unknown; shortMessage?: unknown };
  const code = x.code === undefined ? '' : ` ${String(x.code)}`;
  return [`${x.name}${code}: ${String(x.shortMessage ?? x.message)}`, ...(x.cause === undefined ? [] : errorLines(x.cause))];
}

export type Ended = { answer: unknown } | { error: unknown };
export const ended = (p: Promise<unknown>): Promise<Ended> => p.then((answer) => ({ answer }), (error: unknown) => ({ error }));

// The timers of the system, taken before a test puts its own in their place.
const rest = globalThis.setImmediate;
const settle = async (): Promise<void> => {
  for (let i = 0; i < 4; i++) await new Promise<void>((r) => rest(r));
};
/** Runs the timers one after the other until the work has ended: a retry after a second takes no second. */
export async function untilEnded<T>(work: Promise<T>): Promise<T> {
  let over = false;
  const done = work.finally(() => (over = true));
  done.catch(() => {});
  for (let i = 0; i < 20_000; i++) {
    await settle();
    if (over) return done;
    await vi.advanceTimersToNextTimerAsync();
  }
  throw new Error('the work does not end');
}
