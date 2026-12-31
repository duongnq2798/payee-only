// The one function that decides what stands on the sheet: every row of docs/WEB.md section 3 under /pay, and which of two rows
// wins when both are true. The snapshots are those of the session; a pair is put together from two of them.
import type { PaySnapshot } from '@payeeonly/session';
import { TEXTS } from '@payeeonly/session';
import { beforeAll, expect, test } from 'vitest';
import { pageAdvice } from '../../src/pay/Introduction.tsx';
import { SCENES } from '../../src/pay/stages.ts';
import { NO_ANSWERS, mayGiveUp, viewOf, type Browser, type Elsewhere, type View } from '../../src/pay/view.ts';

type Name = keyof typeof SCENES;
const CHROME: Browser = { wallet: true, share: false };
const PHONE: Browser = { wallet: false, share: true };

const played = {} as Record<Name, PaySnapshot>;
beforeAll(async () => {
  for (const name of Object.keys(SCENES) as Name[]) played[name] = await SCENES[name]();
}, 60_000);

/** What stands in the place of the main action, as a person reads it. A sentence is in quotes, a button is not. */
function shown({ main }: View): string {
  switch (main.is) {
    case 'words':
      return `"${main.text}"`;
    case 'install':
      return 'Get Noir Wallet';
    case 'hand-over':
      return main.share ? 'Share the link' : 'Copy the link';
    case 'receipt':
      return 'Copy the receipt link';
    case 'press':
      return [main.text, main.gold && 'gold', main.busy && `busy: ${main.busyWord}`, main.off && `off: ${main.off}`].filter(Boolean).join(', ');
  }
}
const row = (v: View): string[] => [v.row, v.head ? `${v.head.word} (${v.head.mark})` : '', shown(v)];

const PAY = 'Pay from shielded ZEC, gold';
const ROWS: Array<[Name, string, string, string]> = [
  ['link-refused', 'link-refused', 'Refused (refused)', '"There is nothing to pay"'],
  ['simulated-request', 'simulated-request', 'Refused (refused)', '"This request cannot be paid"'],
  ['checking', 'checking', '', '"Checking the request on BNB Chain"'],
  ['unread', 'unread', '', 'Try again'],
  ['no-factory', 'blocked', 'Refused (refused)', '"This request cannot be paid"'],
  ['flagged', 'blocked', 'Refused (refused)', '"This request cannot be paid"'],
  ['paid-waits', 'blocked', 'Arrived (partway)', '"There is nothing left to pay"'],
  ['paid-settled', 'blocked', 'Paid (done)', '"There is nothing left to pay"'],
  ['part', 'found', '', 'Connect Noir Wallet, gold'],
  ['short', 'late', 'Too late (refused)', '"It is too late to pay this request"'],
  ['expired', 'late', 'Too late (refused)', '"It is too late to pay this request"'],
  ['looking', 'looking', '', '"Looking for Noir Wallet"'],
  ['absent', 'absent', '', 'Get Noir Wallet'],
  ['found', 'found', '', 'Connect Noir Wallet, gold'],
  ['connect-declined', 'found', '', 'Connect Noir Wallet, gold'],
  ['connecting', 'connecting', '', 'Connect Noir Wallet, gold, busy: Answer in the wallet window'],
  ['wrong-network', 'wrong-network', '', 'Connect Noir Wallet, gold'],
  ['connected', 'connected', '', `${PAY}, off: Accept the terms of use first`],
  ['quote-asking', 'connected', '', `${PAY}, off: Looking up the refund address`],
  ['ready', 'connected', '', PAY],
  ['not-enough', 'connected', '', PAY],
  ['not-shielded', 'connected', '', 'Shield your ZEC first, gold'],
  ['shield-asked', 'connected', '', 'Shield your ZEC first, gold, busy: Answer in the wallet window'],
  ['shield-declined', 'connected', '', 'Shield your ZEC first, gold'],
  ['shielding', 'connected', '', `${PAY}, off: Your ZEC is being shielded`],
  ['history-found', 'connected', '', `${PAY}, off: Decide about the refund address first`],
  ['history-unreadable', 'connected', '', `${PAY}, off: Decide about the refund address first`],
  ['refund-not-own', 'connected', '', `${PAY}, off: Confirm that the refund address is yours`],
  ['clock-off', 'connected', '', `${PAY}, off: Set the clock of this computer first`],
  ['too-small', 'connected', '', 'Try again'],
  ['paused', 'connected', '', 'Try again'],
  ['quote-unsigned', 'connected', '', 'Try again'],
  ['bridge-still', 'connected', '', `${PAY}, off: The bridge stands still: see above`],
  ['bridge-unread', 'connected', '', PAY],
  ['declined', 'connected', '', PAY],
  ['signature', 'connected', '', PAY],
  ['given-up', 'connected', '', PAY],
  ['preparing', 'preparing', '', `${PAY}, busy: Getting ready`],
  ['ask-maximum', 'ask-maximum', '', 'Ask the wallet anyway, gold'],
  ['other-tab', 'other-tab', 'At the wallet (now)', '"Another tab is at the wallet"'],
  ['wallet', 'wallet', 'At the wallet (now)', '"Compare both, then answer in Noir Wallet"'],
  ['wallet-overdue', 'wallet', 'At the wallet (now)', '"Compare both, then answer in Noir Wallet"'],
  ['unclear', 'unclear', 'Not known yet (unknown)', '"First find out what the wallet did"'],
  ['sent', 'sent', 'Sent (partway)', 'Copy the receipt link'],
  ['converting', 'sent', 'Converting (now)', 'Copy the receipt link'],
  ['stopped', 'sent', 'Converting (partway)', 'Copy the receipt link'],
  ['delivered', 'sent', 'Arrived (partway)', 'Copy the receipt link'],
  ['settled', 'sent', 'Settled (done)', 'Copy the receipt link'],
  ['refunded', 'sent', 'Refunded (refused)', 'Back to the amount'],
  ['failed', 'sent', 'Failed (refused)', 'Back to the amount'],
  ['too-little', 'sent', 'Too little ZEC (refused)', 'Copy the receipt link'],
  ['earlier-refunded', 'sent', 'Refunded (refused)', 'Go to the other payment'],
  ['wallet-busy', 'wallet-busy', '', '"The wallet still has an earlier request"'],
  ['storage-off', 'storage', '', 'Try again'],
  ['storage-unreadable', 'storage', '', '"Nothing can be paid from this browser"'],
  ['storage-copy', 'sent', 'Seen on Zcash (now)', 'Copy the receipt link'],
  ['other-open', 'other-open', '', 'I have sent it, off: Send it from the simulated wallet first'],
  ['other-open-real', 'other-open', '', 'I have sent it'],
  ['other-open-late', 'other-open', '', 'I have sent it'],
  ['other-open-limit', 'other-open', '', 'I have sent it'],
  ['other-asks', 'other-asks', '', 'I have sent it'],
  ['other-asks-late', 'other-asks', '', 'I have sent it'],
  ['other-unsaved', 'other-open', '', '"Keep this page open"'],
  ['other-said', 'other-said', 'Waiting for the USDT (now)', '"This page looks for it by itself"'],
  ['other-unread', 'other-said', 'Waiting for the USDT (now)', '"This page looks for it by itself"'],
  ['other-limit', 'other-said', 'Stopped looking (partway)', 'Check again'],
  ['other-flagged', 'other-said', 'Waiting for the USDT (now)', '"This page looks for it by itself"'],
  ['other-part', 'other-said', 'Part of it came (partway)', '"Ask the payee before you send more"'],
  ['other-arrived', 'other-said', 'Arrived (partway)', '"There is nothing left to pay"'],
  ['other-settled', 'other-said', 'Paid (done)', '"There is nothing left to pay"'],
];
test.each(ROWS)('%s', (name, ...expected) => expect(row(viewOf(played[name], CHROME))).toEqual(expected));

test('the new price stands on the button', () => {
  const s = played['ask-price'];
  if (s.pay.at !== 'ask-price') throw new Error('no question');
  expect(shown(viewOf(s, CHROME))).toMatch(/^Pay \d\.\d+\sZEC, gold$/);
  expect(shown(viewOf({ ...s, blockers: played['bridge-still'].blockers }, CHROME))).toMatch(/off: The bridge stands still: see above$/);
});

test('a price above the market is not called a change of the amount', () => {
  expect(viewOf(played['ask-price'], CHROME).said).toBe('The amount has changed');
  expect(viewOf(played['ask-market'], CHROME)).toMatchObject({ row: 'ask-price', said: 'The route asks for more than the market' });
});

test('a browser that cannot have the wallet hands the link on, and does not look for it first', () => {
  expect(shown(viewOf(played.absent, PHONE))).toBe('Share the link');
  expect(shown(viewOf(played.absent, { wallet: false, share: false }))).toBe('Copy the link');
  expect(viewOf({ ...played.absent, wallet: { at: 'looking' } }, PHONE).row).toBe('absent');
  expect(viewOf(played.looking, PHONE).row).toBe('looking');
});

// ---- Two rows at once ----

const PAIRS: Array<[string, () => PaySnapshot, string]> = [
  ['a refused link, and a payment on record', () => ({ ...played.sent, link: played['link-refused'].link }), 'link-refused'],
  ['a simulated request, and no storage', () => ({ ...played['simulated-request'], storage: played['storage-off'].storage }), 'simulated-request'],
  ['a payment that was sent, and a request that BNB Chain calls paid', () => ({ ...played.settled, chain: played['paid-settled'].chain }), 'sent'],
  ['a payment that was sent, and an expired request', () => ({ ...played.converting, time: played.expired.time }), 'sent'],
  ['a payment that was sent, and no wallet', () => ({ ...played.converting, wallet: { at: 'absent' } }), 'sent'],
  ['an unclear payment, and storage that cannot be written', () => ({ ...played.unclear, storage: played['storage-off'].storage }), 'unclear'],
  ['an unclear payment, and BNB Chain cannot be read', () => ({ ...played.unclear, chain: played.unread.chain }), 'unclear'],
  ['the wallet asks, and the quote is refused', () => ({ ...played.wallet, quote: played.paused.quote }), 'wallet'],
  ['no storage, and BNB Chain cannot be read', () => ({ ...played.unread, storage: played['storage-off'].storage }), 'storage'],
  ['no storage, and an expired request', () => ({ ...played.expired, storage: played['storage-off'].storage }), 'storage'],
  ['paid, and expired', () => ({ ...played['paid-settled'], time: played.expired.time }), 'blocked'],
  ['BNB Chain cannot be read, and expired', () => ({ ...played.expired, chain: played.unread.chain }), 'unread'],
  ['expired, and no wallet', () => ({ ...played.absent, time: played.expired.time }), 'late'],
  ['expired, and the wallet still has a request', () => ({ ...played['wallet-busy'], time: played.expired.time }), 'late'],
  ['the wallet still has a request, and is not connected', () => ({ ...played['wallet-busy'], wallet: { at: 'found', notice: null } }), 'wallet-busy'],
  ['another wallet has sent, and the payee is on a sanctions list', () => ({ ...played['other-said'], chain: played.flagged.chain }), 'other-said'],
  ['another wallet has sent, and BNB Chain cannot be read', () => ({ ...played['other-said'], chain: played.unread.chain }), 'other-said'],
  ['another wallet has sent, and the request has expired', () => ({ ...played['other-said'], time: played.expired.time }), 'other-said'],
  ['another wallet has sent, and nothing can be stored', () => ({ ...played['other-said'], storage: played['storage-off'].storage }), 'other-said'],
  ['another wallet has sent, and Noir Wallet as well', () => ({ ...played.converting, other: played['other-said'].other }), 'sent'],
  ['the way to another wallet is open, and the time has passed', () => ({ ...played['other-open'], time: played.expired.time }), 'other-open'],
  ['the way to another wallet is open, and all has arrived', () => ({ ...played['other-open'], chain: played['paid-waits'].chain }), 'blocked'],
  ['the way to another wallet is open, and the request is simulated', () => ({ ...played['simulated-request'], other: played['other-open'].other }), 'simulated-request'],
  ['no wallet, and a refused quote', () => ({ ...played.paused, wallet: { at: 'absent' } }), 'absent'],
];
test.each(PAIRS)('%s', (_, make, expected) => expect(viewOf(make(), CHROME).row).toBe(expected));

test('a refused quote and a still bridge: the amount is asked for again', () => {
  expect(shown(viewOf({ ...played['bridge-still'], quote: played.paused.quote }, CHROME))).toBe('Try again');
});

// ---- What stands above the body, and what is read out ----

test('the notice of the last press stands over whatever row applies, and never twice', () => {
  const { pay } = played['given-up'];
  expect(viewOf(played['given-up'], CHROME).notice?.code).toBe('GAVE_UP');
  expect(viewOf({ ...played.checking, pay }, CHROME)).toMatchObject({ row: 'checking', notice: { code: 'GAVE_UP' } });
  const storage = { code: 'STORAGE_WRITE', text: TEXTS.STORAGE_WRITE() };
  expect(viewOf({ ...played.ready, storage, pay: { at: 'idle', notice: storage } }, CHROME)).toMatchObject({ row: 'storage', notice: null });
  expect(viewOf(played.sent, CHROME).notice).toBeNull();
});

test('a change is said in the word at the head, or in a few words of its own', () => {
  const said = (...names: Name[]): Array<string | null> => names.map((n) => viewOf(played[n], CHROME).said);
  expect(said('checking', 'found', 'connect-declined', 'connected', 'ready', 'declined', 'given-up', 'ask-price', 'wallet', 'unclear', 'delivered')).toEqual([
    null, null, 'Not connected', null, 'Ready to pay', 'Not sent', 'Given up', 'The amount has changed', 'At the wallet', 'Not known yet', 'Arrived',
  ]);
});

test('a connection that was declined is said, also while the end of an earlier press still stands there', () => {
  expect(viewOf({ ...played['connect-declined'], pay: played['given-up'].pay }, CHROME)).toMatchObject({ notice: { code: 'GAVE_UP' }, said: 'Not connected' });
});

test('a chain that could not be read is said once, whoever found out', () => {
  const [last] = played.unread.blockers;
  if (!last) throw new Error('nothing stands against it');
  expect(viewOf({ ...played.unread, pay: { at: 'idle', notice: last } }, CHROME)).toMatchObject({ row: 'unread', notice: null });
});

test('the page may be closed only when this browser remembers the payment', () => {
  const copy = 'Keep this page open until you have copied the receipt link. This browser could not store it.';
  expect(pageAdvice(played.converting)).toBe('You can close this page. The payment goes on, and this browser remembers it.');
  expect(pageAdvice(played['storage-copy'])).toBe(copy);
  const { storage } = played['storage-copy'];
  for (const name of ['unclear', 'settled'] as const) expect(pageAdvice({ ...played[name], storage }), name).toBe(copy);
  expect(pageAdvice({ ...played.wallet, storage })).toBe('Keep this page open until the wallet has answered.');
});

test('the body fades only where another thing stands in it', () => {
  const body = (n: Name): string => viewOf(played[n], CHROME).body;
  expect(new Set((['checking', 'looking', 'found', 'connecting', 'wrong-network'] as const).map(body)).size).toBe(1);
  expect(new Set((['sent', 'seen', 'converting', 'delivered'] as const).map(body)).size).toBe(1);
  expect(body('settled')).not.toBe(body('delivered'));
});

// ---- From another wallet ----

test('the simulated wallet has to send before the payer can say so', () => {
  const main = (elsewhere: Elsewhere): string => shown(viewOf(played['other-open'], CHROME, NO_ANSWERS, elsewhere));
  for (const e of ['no', 'sending', 'failed'] as const) expect(main(e), e).toBe('I have sent it, off: Send it from the simulated wallet first');
  expect(main('sent')).toBe('I have sent it');
  // Too late to show the way, and somebody may have sent it all the same.
  expect(shown(viewOf({ ...played['other-open-late'], simulated: true }, CHROME))).toBe('I have sent it');
});

test('how the last act about another wallet ended is read out before the word at the head', () => {
  const said = (n: Name): string | null => viewOf(played[n], CHROME).said;
  expect([said('other-open'), said('other-unsaved'), said('other-said'), said('other-not-taken-back'), said('other-arrived')]).toEqual([null, 'Not stored yet', 'Waiting for the USDT', 'Not taken back', 'Arrived']);
  // Whoever listens hears that the page has stopped looking, and that a look had no answer.
  expect(said('other-limit')).toBe('Stopped looking');
  expect(said('other-open-limit')).toBe(TEXTS.OTHER_LIMIT(false));
  expect(said('other-unread')).toBe(TEXTS.OTHER_UNREAD());
});

test('the notice of a press for Noir Wallet does not stand beside another wallet, but a payment that was given up does', () => {
  const { other } = played['other-said'];
  expect(viewOf({ ...played.declined, other }, CHROME)).toMatchObject({ row: 'other-said', notice: null });
  expect(viewOf({ ...played['given-up'], other }, CHROME)).toMatchObject({ row: 'other-said', notice: { code: 'GAVE_UP' } });
});

test('what the page advises beside another wallet', () => {
  expect(pageAdvice(played['other-open'])).toBe('You can leave this page open while you pay in the other wallet.');
  expect(pageAdvice(played['other-unsaved'])).toBe('Keep this page open. What you said is not stored yet.');
  expect(pageAdvice(played['other-said'])).toBe('You can close this page. This browser remembers that you sent it from another wallet.');
  // Nothing should be paid there any more, and the page does not speak of paying now.
  expect(pageAdvice(played['other-open-late'])).toBe('Do not pay in the other wallet now. If you have sent it already, say so here.');
  expect(pageAdvice(played['other-asks'])).toBe('Say first whether the other wallet has sent it. This page cannot see that.');
  // What cannot be read is nothing that the browser remembers.
  expect(pageAdvice(played['other-unreadable'])).toBe('You can close this page.');
  expect(pageAdvice(played.found)).toContain('from another browser or another wallet, wait.');
  // A payment that is under way comes first.
  expect(pageAdvice({ ...played.wallet, other: played['other-said'].other })).toBe('Keep this page open until the wallet has answered.');
});

// ---- Giving a payment up ----

test('a payment is given up only with the three points, and after the wait or by the word of the payer', () => {
  const three = { walletSynced: true, noActivity: true, balanceUnchanged: true, declinedMyself: false };
  const pay = (n: Name) => {
    const { pay: p } = played[n];
    if (p.at !== 'unclear') throw new Error(`${n} is clear`);
    return p;
  };
  expect(pay('unclear').giveUp.why?.code).toBe('GIVE_UP_WAIT');
  expect(mayGiveUp(pay('unclear'), three)).toBe(false);
  expect(mayGiveUp(pay('unclear'), { ...three, declinedMyself: true })).toBe(true);
  expect(mayGiveUp(pay('unclear'), { ...NO_ANSWERS, declinedMyself: true })).toBe(false);
  expect(pay('unclear-over').giveUp.possible).toBe(true);
  expect(mayGiveUp(pay('unclear-over'), three)).toBe(true);
  for (const point of ['walletSynced', 'noActivity', 'balanceUnchanged'] as const) expect(mayGiveUp(pay('unclear-over'), { ...three, [point]: false })).toBe(false);
  // Something was seen: no word of the payer takes its place.
  expect(pay('unclear-seen').giveUp.why?.code).toBe('GIVE_UP_ROUTE_SEEN');
  expect(mayGiveUp(pay('unclear-seen'), { ...three, declinedMyself: true })).toBe(false);
  expect(shown(viewOf(played['unclear-over'], CHROME, three))).toBe('Give this payment up');
});
