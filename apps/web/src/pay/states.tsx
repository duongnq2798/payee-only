// The page of the payer in every state, for /_states#pay/<name>. The session made the snapshots (stages.ts).
import type { FindView, PaySnapshot } from '@payeeonly/session';
import type { ReactElement } from 'react';
import { once, staged, type State } from '../shared/staged.tsx';
import { NOT_LOADED } from '../shared/useFinding.ts';
import type { OtherParts } from './otherParts.ts';
import * as OtherWallet from './OtherWallet.tsx';
import { PayScreen, type PayActions } from './PayScreen.tsx';
import { EMPTY, type Slip, type SlipActions } from './slip.ts';
import { SCENES, note } from './stages.ts';
import type { Browser } from './view.ts';

const later = async (): Promise<void> => {};
const ACTIONS: PayActions = { retry() {}, acceptTerms() {}, connect: later, useRefundAddress() {}, acceptHistory() {}, acceptStill() {}, refreshQuote: later, pay: later, shield: later, signReceipt: later, openOther() {}, closeOther() {} };
const SLIP_ACTIONS: SlipActions = { answer() {}, typeNote() {}, typeTxid() {}, useTxid() {}, giveUp() {}, forget() {}, checkNow() {}, saidOther() {}, watchOther() {}, confirmNothing() {}, takeBackOther() {}, hasCopied() {}, sendElsewhere() {} };
const CHROME: Browser = { wallet: true, share: false };

export type SceneName = keyof typeof SCENES;
interface Shown {
  scene: SceneName;
  slip?: Partial<Slip>;
  /** The views for another wallet: they are there, unless a state says otherwise. */
  parts?: OtherParts;
  browser?: Browser;
  find?: FindView;
}

const PHONE: Browser = { wallet: false, share: true };
const FOUND: FindView = { at: 'found', receiptLink: 'http://localhost:5175/demo/r#v1.example', code: 'PAID_ON_TIME_SHIELDED', label: 'Paid on time, from shielded ZEC' };
const ALL = { walletSynced: true, noActivity: true, balanceUnchanged: true, declinedMyself: true };

/** The same scenes again, in another browser or with what the payer has filled in. */
const MORE: Record<string, Shown> = {
  'absent-phone': { scene: 'absent', browser: PHONE },
  'absent-phone-part': { scene: 'part-real', browser: PHONE },
  'absent-other-browser': { scene: 'absent', browser: { wallet: false, share: false } },
  'unclear-id-refused': { scene: 'unclear', slip: { txid: 'the wrong one', txidNote: note('TXID_EARLIER') } },
  'unclear-give-up': { scene: 'unclear', slip: { answers: ALL } },
  'unclear-give-up-refused': { scene: 'unclear-over', slip: { answers: ALL, giveUpNote: note('GIVE_UP_ROUTE_UNREAD') } },
  'sent-again': { scene: 'seen', slip: { sentAgain: true } },
  'settled-note': { scene: 'settled', slip: { note: 'Order 47' } },
  'other-open-phone': { scene: 'other-open-real', browser: PHONE },
  'other-open-sending': { scene: 'other-open', slip: { elsewhere: 'sending' } },
  'other-open-failed': { scene: 'other-open', slip: { elsewhere: 'failed' } },
  'other-open-sent': { scene: 'other-open', slip: { elsewhere: 'sent' } },
  'other-settled-looking': { scene: 'other-settled', find: { at: 'looking', since: 0 } },
  'other-settled-found': { scene: 'other-settled', find: FOUND },
  'other-settled-none': { scene: 'other-settled', find: { at: 'none', note: { code: 'FIND_NOTHING', text: '' } } },
  'other-settled-not-loaded': { scene: 'other-settled', find: NOT_LOADED },
  'other-asks-phone': { scene: 'other-asks', browser: PHONE },
  'other-asks-loading': { scene: 'other-asks', parts: null },
  'other-open-loading': { scene: 'other-open', parts: null },
  'other-said-failed': { scene: 'other-said', parts: 'failed' },
  'paid-settled-found': { scene: 'paid-settled', find: FOUND },
  'refunded-kept': { scene: 'refunded', slip: { kept: true } },
};
export const SHOWN: Record<string, Shown> = { ...Object.fromEntries(Object.keys(SCENES).map((scene) => [scene, { scene: scene as SceneName }])), ...MORE };

/** Shortly after the page has looked the last time, or after the wallet was asked. */
function nowIn({ pay }: PaySnapshot): number | null {
  if (pay.at === 'wallet') return pay.askedAt + (pay.overdue ? 200_000 : 15_000);
  return pay.at === 'unclear' ? (pay.seen.readAt ?? pay.askedAt) + 2_000 : null;
}

export function screenOf(snapshot: PaySnapshot, { slip, browser = CHROME, find = { at: 'idle' }, parts = OtherWallet }: Omit<Shown, 'scene'> = {}): ReactElement {
  return <PayScreen name={snapshot.simulated ? 'demo/pay' : 'pay'} now={nowIn(snapshot)} held={{ snapshot, session: ACTIONS, browser, slip: { ...EMPTY, ...slip }, slipActions: SLIP_ACTIONS, parts, find, look() {} }} />;
}

/** Several states show one scene, which is played once. */
const PLAYED = Object.fromEntries(Object.entries(SCENES).map(([name, play]) => [name, once(play)])) as typeof SCENES;

/** What the static HTML holds. */
export const STATIC = <PayScreen name="pay" held={null} now={null} />;

export const STATES: State[] = [{ name: 'static', element: STATIC }, ...Object.entries(SHOWN).map(([name, shown]) => staged(name, PLAYED[shown.scene], (snapshot) => screenOf(snapshot, shown)))];
