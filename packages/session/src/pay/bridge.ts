// The bridge that credits ZEC (docs/SESSION.md section 5.7): whether it moves, how old that knowledge is, and whether
// the payer accepted that it stands still (M13). One look at a time, and none that can hold anything for longer than
// LIMITS.bridgeAnswerMs.
import { LIMITS } from '../config.js';
import type { BridgeLook, Stop } from '../ports.js';
import { isRecent } from '../rules.js';
import { BRIDGE_SAYS, forAtLeast, note } from '../texts.js';
import type { BridgeView, PayView } from '../types.js';
import { sameRun, type PayContext } from './context.js';

/** What a look has found. `unread` also when none could be made. */
export type Looked = 'moving' | 'still' | 'unread';

/**
 * What the looks have found, apart from the snapshot: the screen shows it only while it says something about the payment
 * (`bridgeOnScreen`). `askedAt`: when the look was asked for that found it.
 */
export interface BridgeKnown {
  found:
    | { at: 'none' }
    | { at: 'asking' }
    | { at: 'moving'; askedAt: number; readAt: number }
    | { at: 'still'; quietMs: number; askedAt: number; readAt: number; accepted: boolean }
    | { at: 'unread'; readAt: number };
  /** Public data is read for the payment on the screen, so the bridge is looked at again for it. */
  followed: boolean;
}
export const nothingKnown = (): BridgeKnown => ({ found: { at: 'none' }, followed: false });

export interface Bridge {
  /** Looks now, or waits for the look that is under way. */
  ask(): Promise<Looked>;
  /** Looks when the last look is older than this. */
  renew(ageMs: number): void;
  /** M13: whether what is known is recent enough for a press, and no newer look is under way. */
  isRecent(): boolean;
  /** M13: ends when a look exists that is recent enough for a press, or when the new one had no answer. */
  forPress(): Promise<unknown>;
  accept(accepted: boolean): void;
  /** Another payment: the bridge is looked at anew, and what was accepted counts no more. A stand-still that was found does. */
  anew(): void;
  /** Whether somebody looks again for the payment on the screen. Else nothing is said about the bridge any more. */
  follow(on: boolean): void;
  /** What a look changes in the words about the payment on the screen, in the same moment. */
  onLook(change: (p: PayView, looked: Looked) => PayView): void;
  stop(): void;
}

/** The port's answer, when it is one (T2). A shorter pause is no stand-still. */
function lookOf(answer: BridgeLook): BridgeLook | null {
  if (answer.moving === true) return { moving: true };
  return answer.moving === false && Number.isFinite(answer.quietMs) && answer.quietMs >= LIMITS.bridgeQuietMs ? { moving: false, quietMs: answer.quietMs } : null;
}

export function createBridge(c: PayContext, known: BridgeKnown): Bridge {
  const { ports, live } = c;
  const now = (): number => ports.clock.now();
  let underWay: Promise<Looked> | null = null;
  let giveUpWaiting: Stop = () => {};
  /** When the last look that came to its end was asked for, with an answer or without one. */
  let triedAt = 0;
  let onLook: (p: PayView, looked: Looked) => PayView = (p) => p;

  /** Null: no answer in time, none that can be used, or the session was stopped. */
  function answerInTime(): Promise<BridgeLook | null> {
    return new Promise((resolve) => {
      const end = (look: BridgeLook | null): void => {
        cancel();
        resolve(look);
      };
      const cancel = ports.clock.after(LIMITS.bridgeAnswerMs, () => end(null));
      giveUpWaiting = () => end(null);
      const answer = async (): Promise<BridgeLook | null> => lookOf(await ports.bridge());
      answer().then(end, () => end(null));
    });
  }

  /** The notice of a press that the stand-still has stopped goes when that is over, or accepted. */
  function withoutNotice(p: PayView): PayView {
    const stands = known.found.at === 'still' && !known.found.accepted;
    return p.at === 'idle' && p.notice?.code === 'BRIDGE_STILL' && !stands ? { at: 'idle', notice: null } : p;
  }
  function put(found: BridgeKnown['found']): void {
    known.found = found;
    live.set({ pay: withoutNotice(live.get().pay) });
  }

  function ask(): Promise<Looked> {
    // P2: no service hears from a visitor who has not accepted the terms.
    if (!c.started || !live.get().terms.accepted) return Promise.resolve('unread');
    if (known.found.at === 'none') put({ at: 'asking' });
    underWay ??= look();
    return underWay;
  }
  async function look(): Promise<Looked> {
    const here = sameRun(c);
    const askedAt = now();
    const answer = await answerInTime();
    if (!here()) return 'unread';
    underWay = null;
    triedAt = askedAt;
    const looked = !answer ? 'unread' : answer.moving ? 'moving' : 'still';
    const next = foundBy(answer, askedAt);
    known.found = next;
    live.set({ pay: onLook(withoutNotice(live.get().pay), looked) });
    return looked;
  }
  function foundBy(answer: BridgeLook | null, askedAt: number): BridgeKnown['found'] {
    const old = known.found;
    const readAt = now();
    // No answer does not make a bridge move that stood still.
    if (!answer) return old.at === 'still' ? old : { at: 'unread', readAt };
    if (answer.moving) return { at: 'moving', askedAt, readAt };
    // The payer accepted one stand-still. This is the same one when it reaches back to the last look that found it.
    const same = old.at === 'still' && readAt - answer.quietMs <= old.askedAt;
    return { at: 'still', quietMs: answer.quietMs, askedAt, readAt, accepted: same && old.accepted };
  }
  const recent = (): boolean => (known.found.at === 'moving' || known.found.at === 'still') && isRecent(known.found.askedAt, now(), LIMITS.bridgeMaxAgeMs) && !underWay;

  return {
    ask,
    renew(ageMs) {
      if (!isRecent(triedAt, now(), ageMs - 1)) void ask();
    },
    isRecent: recent,
    forPress: () => (recent() ? Promise.resolve() : ask()),
    accept(accepted) {
      c.lastAct = now();
      // Nobody accepts what is not on the screen. Taking it back counts always.
      if (known.found.at === 'still' && (!accepted || live.get().bridge.at === 'still')) put({ ...known.found, accepted });
    },
    anew() {
      triedAt = 0;
      if (known.found.at === 'still') put({ ...known.found, accepted: false });
    },
    follow(on) {
      known.followed = on;
      live.set({});
    },
    onLook: (change) => void (onLook = change),
    stop() {
      underWay = null;
      if (known.found.at === 'asking') known.found = { at: 'none' };
      giveUpWaiting();
    },
  };
}

/** Whether a payment that was, or may have been, sent still waits for the bridge to record its deposit. */
export const waitsForBridge = (p: PayView): boolean =>
  p.at === 'unclear' || (p.at === 'sent' && (p.track.stage === 'sent' || p.track.stage === 'seen') && !p.track.invoice?.covered);

/**
 * What the screen shows of it, with the text that is true for its payment. Nothing while the wallet or another tab decides, and
 * nothing once the bridge has done its part for the payment or nobody looks at it any more.
 */
export function bridgeOnScreen({ found, followed }: BridgeKnown, pay: PayView): BridgeView {
  const after = pay.at === 'sent' || pay.at === 'unclear';
  if (pay.at === 'wallet' || pay.at === 'other-tab' || (after && !(followed && waitsForBridge(pay)))) return { at: 'none' };
  if (found.at === 'none' || found.at === 'asking') return found;
  const { readAt } = found;
  if (found.at === 'moving') return { at: 'moving', readAt };
  if (found.at === 'unread') return { at: 'unread', readAt, text: after ? BRIDGE_SAYS.unreadAfter() : BRIDGE_SAYS.unreadBefore() };
  const { quietMs, accepted } = found;
  const since = forAtLeast(quietMs);
  return { at: 'still', quietMs, readAt, accepted, text: after ? BRIDGE_SAYS.held(since, pay.at === 'sent') : note('BRIDGE_STILL', since).text };
}
