// The page of the payer in every state, for /_states#pay/<name>. The session made the snapshots (stages.ts).
import type { PaySnapshot } from '@payeeonly/session';
import type { ReactElement } from 'react';
import { once, staged, type State } from '../shared/staged.tsx';
import { PayScreen, type PayActions } from './PayScreen.tsx';
import { EMPTY, type Slip, type SlipActions } from './slip.ts';
import { SCENES, note } from './stages.ts';
import type { Browser } from './view.ts';

const later = async (): Promise<void> => {};
const ACTIONS: PayActions = { retry() {}, acceptTerms() {}, connect: later, useRefundAddress() {}, acceptHistory() {}, acceptStill() {}, refreshQuote: later, pay: later, shield: later, signReceipt: later };
const SLIP_ACTIONS: SlipActions = { answer() {}, typeNote() {}, typeTxid() {}, useTxid() {}, giveUp() {}, forget() {}, checkNow() {} };
const CHROME: Browser = { wallet: true, share: false };

export type SceneName = keyof typeof SCENES;
interface Shown {
  scene: SceneName;
  slip?: Partial<Slip>;
  browser?: Browser;
}

const ALL = { walletSynced: true, noActivity: true, balanceUnchanged: true, declinedMyself: true };

/** The same scenes again, in another browser or with what the payer has filled in. */
const MORE: Record<string, Shown> = {
  'absent-phone': { scene: 'absent', browser: { wallet: false, share: true } },
  'absent-other-browser': { scene: 'absent', browser: { wallet: false, share: false } },
  'unclear-id-refused': { scene: 'unclear', slip: { txid: 'the wrong one', txidNote: note('TXID_EARLIER') } },
  'unclear-give-up': { scene: 'unclear', slip: { answers: ALL } },
  'unclear-give-up-refused': { scene: 'unclear-over', slip: { answers: ALL, giveUpNote: note('GIVE_UP_ROUTE_UNREAD') } },
  'sent-again': { scene: 'seen', slip: { sentAgain: true } },
  'settled-note': { scene: 'settled', slip: { note: 'Order 47' } },
  'refunded-kept': { scene: 'refunded', slip: { kept: true } },
};
export const SHOWN: Record<string, Shown> = { ...Object.fromEntries(Object.keys(SCENES).map((scene) => [scene, { scene: scene as SceneName }])), ...MORE };

/** Shortly after the page has looked the last time, or after the wallet was asked. */
function nowIn({ pay }: PaySnapshot): number | null {
  if (pay.at === 'wallet') return pay.askedAt + (pay.overdue ? 200_000 : 15_000);
  return pay.at === 'unclear' ? (pay.seen.readAt ?? pay.askedAt) + 2_000 : null;
}

export function screenOf(snapshot: PaySnapshot, { slip, browser = CHROME }: Omit<Shown, 'scene'> = {}): ReactElement {
  return <PayScreen name={snapshot.simulated ? 'demo/pay' : 'pay'} now={nowIn(snapshot)} held={{ snapshot, session: ACTIONS, browser, slip: { ...EMPTY, ...slip }, slipActions: SLIP_ACTIONS }} />;
}

/** Several states show one scene, which is played once. */
const PLAYED = Object.fromEntries(Object.entries(SCENES).map(([name, play]) => [name, once(play)])) as typeof SCENES;

/** What the static HTML holds. */
export const STATIC = <PayScreen name="pay" held={null} now={null} />;

export const STATES: State[] = [{ name: 'static', element: STATIC }, ...Object.entries(SHOWN).map(([name, shown]) => staged(name, PLAYED[shown.scene], (snapshot) => screenOf(snapshot, shown)))];
