// What stands on the sheet, from what the session knows. One pure function: the rows of docs/WEB.md section 3 under /pay, the
// order in which they win over each other, the word at the head, and what stands in the place of the main action.
import type { GiveUpAnswers, Note, PaySnapshot, PayView } from '@payeeonly/session';
import { inZec } from '../ground/format.ts';
import type { MarkState } from '../kit/mark.tsx';
import { REQUEST } from '../shared/request.ts';
import { headOf } from '../shared/steps.ts';

export type Unclear = Extract<PayView, { at: 'unclear' }>;
export type Answers = Required<GiveUpAnswers>;
export const NO_ANSWERS: Answers = { walletSynced: false, noActivity: false, balanceUnchanged: false, declinedMyself: false };

/** What this browser can do, whatever the session finds in it. */
export interface Browser {
  /** Chrome on a computer: the only place for Noir Wallet. */
  wallet: boolean;
  /** A phone that hands a link on by itself. */
  share: boolean;
}

export type Row =
  | 'link-refused' | 'simulated-request' | 'storage'
  | 'checking' | 'unread' | 'blocked' | 'late' | 'wallet-busy'
  | 'looking' | 'absent' | 'found' | 'connecting' | 'wrong-network' | 'connected'
  | 'preparing' | 'ask-price' | 'ask-maximum' | 'other-tab' | 'wallet' | 'unclear' | 'sent';

export type Press = 'retry' | 'connect' | 'shield' | 'pay' | 'pay-price' | 'pay-anyway' | 'refresh' | 'forget' | 'give-up';

/** The place of the main action holds one button, or one sentence. */
export type Main =
  | { is: 'words'; text: string }
  | { is: 'press'; press: Press; text: string; gold?: true; busyWord?: string; busy?: boolean; off?: string; tick?: true }
  | { is: 'install' }
  | { is: 'hand-over'; share: boolean }
  | { is: 'receipt' };

export interface View {
  row: Row;
  /** The body fades when this changes. Rows that show the same thing further on share it. */
  body: string;
  head: { mark: MarkState; word: string } | null;
  main: Main;
  /** How the last press ended, unless the body says the same. */
  notice: Note | null;
  /** What is read out when it changes. */
  said: string | null;
}

/** A gold button is off as long as something is open. This says in a few words what the first open point asks for. */
const OPEN: Readonly<Record<string, string>> = {
  TERMS: 'Accept the terms of use first',
  REFUND_OWN: 'Confirm that the refund address is yours',
  HISTORY_ASKING: 'Looking up the refund address',
  HISTORY_ACCEPT: 'Decide about the refund address first',
  QUOTE_ASKING: 'Asking for the amount',
  QUOTE_NONE: 'Asking for the amount',
  CLOCK: 'Set the clock of this computer first',
  BRIDGE_STILL: 'The bridge stands still: see above',
};
/** A tick on this page is the answer to these. */
const TICKED = ['TERMS', 'HISTORY_ACCEPT', 'BRIDGE_STILL'];
const offBy = ([first]: readonly Note[]): { off?: string; tick?: true } => (first ? { off: OPEN[first.code] ?? first.text, ...(TICKED.includes(first.code) && { tick: true }) } : {});

/** The three points are confirmed, and nothing stands against it but a wait that the payer's own decline takes the place of. */
export const mayGiveUp = ({ giveUp }: Unclear, a: Answers): boolean =>
  a.walletSynced && a.noActivity && a.balanceUnchanged && (giveUp.possible || (giveUp.why?.code === 'GIVE_UP_WAIT' && a.declinedMyself));

const NOT_READ = ['ROUTE_UNREAD', 'CHAIN_UNREAD'];
/** The word over a notice. A press that ended without a payment never sent anything. */
export function noticeHead({ code }: Note): { mark: MarkState; word: string } {
  if (code === 'GAVE_UP') return { mark: 'unknown', word: 'Given up' };
  if (NOT_READ.includes(code)) return { mark: 'unknown', word: 'Could not check' };
  return { mark: 'refused', word: code.startsWith('CONNECT_') || code === 'WALLET_SILENT' ? 'Not connected' : 'Not sent' };
}

function walletOf({ wallet, simulated }: PaySnapshot, browser: Browser): 'looking' | 'absent' | 'found' | 'connecting' | 'wrong-network' | 'connected' {
  // Nobody waits three seconds for a wallet that this browser cannot have.
  return wallet.at === 'looking' && !simulated && !browser.wallet ? 'absent' : wallet.at;
}

/** The first row that applies. */
export function rowOf(s: PaySnapshot, browser: Browser): Row {
  if (s.link.at === 'refused') return 'link-refused';
  if (s.chain.at === 'blocked' && s.chain.why.code === 'SIMULATED_REQUEST') return 'simulated-request';
  if (s.pay.at !== 'idle') return s.pay.at;
  if (s.storage) return 'storage';
  if (s.chain.at !== 'ok') return s.chain.at;
  if (s.time?.state !== 'ok') return 'late';
  // While the wallet asks about shielding, the questions stay where they are.
  if (s.shield.at !== 'wallet' && s.blockers.some((b) => b.code === 'WALLET_BUSY')) return 'wallet-busy';
  return walletOf(s, browser);
}

/** Before the amount is asked for, the sheet says one thing: about what it costs, and what comes next. */
const BEFORE: readonly Row[] = ['checking', 'looking', 'found', 'connecting', 'wrong-network'];

const PAY = 'Pay from shielded ZEC';
const words = (text: string): Main => ({ is: 'words', text });
const TRY_AGAIN: Main = { is: 'press', press: 'retry', text: 'Try again' };
/** Before the payer can pay from shielded funds, there have to be some. */
const SHIELD = { is: 'press', press: 'shield', text: 'Shield your ZEC first', gold: true, busyWord: 'Answer in the wallet window' } as const satisfies Main;
const NOT_HERE = ['STORAGE_UNREADABLE', 'TABS_OFF'];

function mainOf(row: Row, s: PaySnapshot, browser: Browser, answers: Answers): Main {
  const { pay } = s;
  switch (row) {
    case 'link-refused':
      return words('There is nothing to pay');
    case 'simulated-request':
      return words('This request cannot be paid');
    case 'blocked':
      return words(s.chain.at === 'blocked' && s.chain.why.code === 'ALREADY_PAID' ? 'There is nothing left to pay' : 'This request cannot be paid');
    case 'storage':
      return NOT_HERE.includes(s.storage?.code ?? '') ? words('Nothing can be paid from this browser') : TRY_AGAIN;
    case 'checking':
      return words('Checking the request on BNB Chain');
    case 'unread':
      return TRY_AGAIN;
    case 'late':
      return words('It is too late to pay this request');
    case 'wallet-busy':
      return words('The wallet still has an earlier request');
    case 'looking':
      return words('Looking for Noir Wallet');
    case 'absent':
      return browser.wallet ? { is: 'install' } : { is: 'hand-over', share: browser.share };
    case 'found':
    case 'wrong-network':
    case 'connecting':
      return { is: 'press', press: 'connect', text: 'Connect Noir Wallet', gold: true, busyWord: 'Answer in the wallet window', busy: row === 'connecting' };
    case 'connected':
      if (s.quote.at === 'refused') return { is: 'press', press: 'refresh', text: 'Try again' };
      if (s.shield.at === 'wallet') return { ...SHIELD, busy: true };
      if (s.blockers.length === 0 && s.shield.at === 'moving') return { is: 'press', press: 'pay', text: PAY, gold: true, off: 'Your ZEC is being shielded' };
      if (s.blockers.length === 0 && s.wallet.at === 'connected' && s.wallet.enough === 'after-shielding') return SHIELD;
      return { is: 'press', press: 'pay', text: PAY, gold: true, busyWord: 'Getting ready', ...offBy(s.blockers) };
    case 'preparing':
      return { is: 'press', press: 'pay', text: PAY, gold: true, busyWord: 'Getting ready', busy: true };
    case 'ask-price':
      return { is: 'press', press: 'pay-price', text: pay.at === 'ask-price' ? `Pay ${inZec(pay.nowZat)}` : PAY, gold: true, ...offBy(s.blockers) };
    case 'ask-maximum':
      return { is: 'press', press: 'pay-anyway', text: 'Ask the wallet anyway', gold: true, ...offBy(s.blockers) };
    case 'other-tab':
      return words('Another tab is at the wallet');
    case 'wallet':
      return words('Compare both, then answer in Noir Wallet');
    case 'unclear':
      return pay.at === 'unclear' && mayGiveUp(pay, answers) ? { is: 'press', press: 'give-up', text: 'Give this payment up', busyWord: 'Looking once more' } : words('First find out what the wallet did');
    case 'sent': {
      const stage = pay.at === 'sent' ? pay.track.stage : null;
      if (stage !== 'refunded' && stage !== 'failed') return { is: 'receipt' };
      return { is: 'press', press: 'forget', text: s.earlier ? 'Go to the other payment' : 'Back to the amount' };
    }
  }
}

function headAt(row: Row, s: PaySnapshot): View['head'] {
  const refused = { mark: 'refused', word: 'Refused' } as const;
  switch (row) {
    case 'link-refused':
    case 'simulated-request':
      return refused;
    case 'blocked': {
      if (s.chain.at !== 'blocked' || s.chain.why.code !== 'ALREADY_PAID') return refused;
      return REQUEST[s.chain.invoice?.status ?? 'arrived'];
    }
    case 'late':
      return { mark: 'refused', word: 'Too late' };
    case 'wallet':
    case 'other-tab':
      return { mark: 'now', word: 'At the wallet' };
    case 'unclear':
      return { mark: 'unknown', word: 'Not known yet' };
    case 'sent':
      return s.pay.at === 'sent' ? headOf(s.pay) : null;
    default:
      return null;
  }
}

export const unreadText = ({ blockers }: PaySnapshot): string | null => blockers.find((b) => b.code === 'CHAIN_UNREAD')?.text ?? null;

/** The text that the body of a row shows for a note, so that no note stands on the sheet twice. */
function bodyText(row: Row, s: PaySnapshot): string | null {
  if (row === 'storage') return s.storage?.text ?? null;
  if (row === 'unread') return unreadText(s);
  return row === 'blocked' && s.chain.at === 'blocked' ? s.chain.why.text : null;
}

const SAID: Partial<Record<Row, string>> = {
  unread: 'Could not check',
  absent: 'Noir Wallet is not in this browser',
  'ask-price': 'The amount has changed',
  'ask-maximum': 'The wallet did not say whether it holds enough',
};

export function viewOf(s: PaySnapshot, browser: Browser, answers: Answers = NO_ANSWERS): View {
  const row = rowOf(s, browser);
  const head = headAt(row, s);
  const last = s.pay.at === 'idle' ? s.pay.notice : null;
  const notice = last && last.text !== bodyText(row, s) ? last : null;
  const main = mainOf(row, s, browser, answers);
  const open = row === 'connected' && main.is === 'press' && main.off === undefined && main.busy !== true;
  const ready = !open ? null : main.press === 'pay' ? 'Ready to pay' : main.press === 'shield' ? 'Your ZEC is not shielded yet' : null;
  // A connection that failed is later than what the last payment ended with.
  const news = (row === 'found' && s.wallet.at === 'found' && s.wallet.notice) || notice;
  const settled = s.pay.at === 'sent' && s.pay.track.stage === 'settled';
  return {
    row,
    body: BEFORE.includes(row) ? 'before' : settled ? 'settled' : row,
    head,
    main,
    notice,
    said: head?.word ?? (news ? noticeHead(news).word : ((s.pay.at === 'ask-price' && s.pay.market ? 'The route asks for more than the market' : SAID[row]) ?? ready)),
  };
}
