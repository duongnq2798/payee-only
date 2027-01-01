// Every state of the page as HTML: one heading for the page, one main action, no word that the product may not say.
import { LIMITS, LINKED } from '@payeeonly/session';
import { expect, test } from 'vitest';
import { moment } from '../../src/ground/format.ts';
import { SCENES } from '../../src/pay/stages.ts';
import { SHOWN, STATIC, screenOf } from '../../src/pay/states.tsx';
import { SIMULATION } from '../../src/shared/simulation.ts';
import { htmlOf, wordsIn, type Html } from '../kit/html.ts';

/** SPEC section 2, and what DIRECTION section 2 replaces. */
const NEVER = /anonym|untrace|guarante|private payment|zero risk|production secure|\binvoice\b|\bvault\b|\bdelivered\b|\bcredited\b|\bdue\b|\bplease\b|!| - | \u2013 |\u2014/i;

function holds(name: string, page: Html): void {
  const seen = page.heard.replaceAll('\u00a0', ' ');
  expect(page.tags.filter((t) => t.name === 'h1'), name).toHaveLength(1);
  expect(page.tags.filter((t) => t.name === 'h2'), name).toHaveLength(1);
  expect(page.all('style'), name).toEqual([]);
  expect(NEVER.exec(seen)?.[0], `${name}: ${seen}`).toBeUndefined();
  // One place for the main action, with one wide button or one sentence in it.
  const place = page.html.split('class="row action"');
  expect(place, name).toHaveLength(2);
  expect((place[1]?.match(/data-wide="true"/g) ?? []).length + (place[1]?.match(/class="action-text"/g) ?? []).length, name).toBe(1);
  expect(place[0], name).not.toContain('data-wide');
}

test('the static HTML', () => holds('static', htmlOf(STATIC)));

test.each(Object.keys(SHOWN))('%s', async (name) => {
  const shown = SHOWN[name];
  if (!shown) throw new Error(name);
  holds(name, htmlOf(screenOf(await SCENES[shown.scene](), shown)));
});

/** What stands on the page without opening anything. */
const openly = async (name: string): Promise<string> => {
  const shown = SHOWN[name];
  if (!shown) throw new Error(name);
  const { html } = htmlOf(screenOf(await SCENES[shown.scene](), shown));
  const seen = html.replace(/<div class="body-view" data-room.*?(?=<div tabindex="-1" class="body-view")/s, '').replace(/<\/summary>.*?<\/details>/gs, '</summary></details>');
  return wordsIn(seen).replaceAll('\u00a0', ' ');
};

test('before the press it stands there that a payment is final, and at the wallet again', async () => {
  expect(await openly('ready')).toContain('nobody can take it back');
  expect(await openly('ready-real')).toContain('nobody can take it back');
  expect(await openly('wallet')).toContain('nobody can take it back');
});

test('an amount that is asked for is hollow, and solid once the USDT is there', async () => {
  const hollow = async (name: string): Promise<boolean> => /class="amount"[^>]*data-hollow/.test(htmlOf(screenOf(await SCENES[SHOWN[name]!.scene](), SHOWN[name]!)).html.split('pay-now')[0] ?? '');
  expect(await hollow('ready')).toBe(true);
  expect(await hollow('settled')).toBe(false);
});

test('a link that is no request leads on: one press, to the simulation', async () => {
  const played = await SCENES['link-refused']();
  const pressesOf = (simulated: boolean): string[] => (/class="pay-now">(.*?)class="pay-around"/s.exec(htmlOf(screenOf({ ...played, simulated })).html)?.[1] ?? '').match(/<a [^>]*class="button"[^>]*|<button[^>]*/g) ?? [];
  expect(pressesOf(false)).toEqual([expect.stringContaining(`href="${SIMULATION.href}"`)]);
  // There already.
  expect(pressesOf(true)).toEqual([]);
});

test('the estimate stays until the terms are accepted', async () => {
  const about = /You send, about([\d.]+ ZEC)/;
  const [, before] = about.exec(await openly('found')) ?? [];
  expect(before).toBeDefined();
  expect(about.exec(await openly('connected'))?.[1]).toBe(before);
  expect(await openly('ready')).not.toMatch(about);
});

// ---- From another wallet ----

const THERE = 'Pay from another Zcash wallet';
/** Without the room of the highest view, which nobody can reach. */
const seenOf = (html: string): string => html.replace(/<div class="body-view" data-room.*?(?=<div tabindex="-1" class="body-view")/s, '');
const buttons = (name: keyof typeof SHOWN): Promise<string[]> => {
  const shown = SHOWN[name];
  if (!shown) throw new Error(name);
  return SCENES[shown.scene]().then((s) => [...htmlOf(screenOf(s, shown)).html.replace(/<div class="body-view" data-room.*?(?=<div tabindex="-1" class="body-view")/s, '').matchAll(/<button[^>]*>(.*?)<\/button>/gs)].map((m) => wordsIn((m[1] as string).replace(/<span[^>]*aria-hidden.*$/s, ''))));
};

test('the way to another wallet stands on the sheet wherever nothing is paid yet, and nowhere else', async () => {
  for (const name of ['looking', 'absent', 'absent-phone', 'found', 'wrong-network', 'connected', 'ready'] as const) expect(await buttons(name), name).toContain(THERE);
  for (const name of ['checking', 'unread', 'flagged', 'part', 'absent-phone-part', 'expired', 'short', 'connecting', 'wallet', 'sent', 'other-open', 'other-said', 'storage-off', 'wallet-busy'] as const) expect(await buttons(name), name).not.toContain(THERE);
});

test('a phone reads of both ways, or why the second one is closed', async () => {
  const words = async (name: string): Promise<string> => htmlOf(screenOf(await SCENES[SHOWN[name]!.scene](), SHOWN[name])).words.replaceAll('\u00a0', ' ');
  expect(await words('absent-phone')).toMatch(/Open this link in Chrome on a computer.*Or use another Zcash wallet/s);
  // The one way that a phone can finish: its button stands with its sentence, over the two that pay nothing from here.
  const seen = (await buttons('absent-phone')).filter((b) => b === THERE);
  const { html } = htmlOf(screenOf(await SCENES.absent(), SHOWN['absent-phone']));
  expect(seen).toHaveLength(1);
  expect(html.indexOf(THERE)).toBeGreaterThan(html.indexOf('Or use another Zcash wallet'));
  expect(html.indexOf(THERE)).toBeLessThan(html.indexOf(SIMULATION.text));
  const part = await words('absent-phone-part');
  expect(part).toMatch(/Open this link in Chrome on a computer.*A part of this amount has already arrived/s);
  expect(part).not.toContain('Or use another Zcash wallet');
});

test('five steps: the amount in plain digits, the whole address, one warning, and nothing gold', async () => {
  const s = await SCENES['other-open-real']();
  if (s.link.at !== 'ok') throw new Error('no request');
  const { html, words } = htmlOf(screenOf(s));
  const view = html.slice(html.indexOf('data-takes-focus'), html.indexOf('class="band'));
  expect(view.match(/<li>/g)).toHaveLength(5);
  expect(view).not.toContain('data-kind="gold"');
  expect(view.match(/class="notice"/g)).toHaveLength(1);
  // What loses everything is the loud sentence.
  expect(view).toMatch(/data-loud="true"(?:(?!<\/li>).)*On any other network the money is lost/s);
  // The other wallet knows nothing of the expiry, and a payment needs time before it.
  const { expiry } = s.link.terms;
  expect(words).toContain(`Pay before ${moment(Number(expiry) * 1000 - LIMITS.minSendMarginMs)}`);
  expect(words).toMatch(/The request expires at .*UTC\. What arrives later still goes to the payee, but its receipt says that it came too late\./);
  for (const said of ['Not Swap: only Pay delivers an exact amount.', 'Choose USDT on Binance Smart Chain', 'On any other network the money is lost', 'The same address belongs to nobody there.', 'In the USDT field, not in the dollar field.', 'Then pay once.', 'Then come back here and press I have sent it.', 'The names may differ in your version.']) expect(words).toContain(said);
  expect(wordsIn(view).replaceAll(/\s/g, '')).toContain(s.link.invoiceAddress);
  expect(await buttons('other-open-real')).toEqual(expect.arrayContaining(['Copy the address', 'Copy the amount', 'I have sent it', 'Back to Noir Wallet']));
  expect(await buttons('other-open-phone')).toContain('Back');
  // A thousand has no separator: the other wallet would read 1,500 as one and a half.
  const much = { ...s, link: { ...s.link, terms: { ...s.link.terms, amount: 1500n * 10n ** 18n } } };
  expect(htmlOf(screenOf(much)).words).toContain('1500.00');
  // No promise that it works, and no time: we have made no payment that way.
  expect(wordsIn(view)).not.toMatch(/minute|second|we tested|our own payment/i);
});

test('the simulation offers no address to copy and no code, and sends from a wallet of its own', async () => {
  for (const name of ['other-open', 'other-open-sent', 'other-open-failed'] as const) {
    const s = await SCENES['other-open']();
    if (s.link.at !== 'ok') throw new Error('no request');
    const html = seenOf(htmlOf(screenOf(s, SHOWN[name])).html);
    // On the whole page: what is asked for stands beside the steps, under the name that they use.
    expect(html, name).not.toContain('Copy the');
    expect(html, name).not.toContain('pay-code');
    const all = wordsIn(html).replaceAll(/\s/g, '');
    for (const address of [s.link.invoiceAddress, s.link.terms.payee]) expect(all, name).not.toContain(address);
    expect(wordsIn(html), name).toContain('Do not send real money to any address on this page.');
  }
  expect(await buttons('other-open')).toContain('Send it from the simulated wallet');
  expect(await openly('other-open')).not.toContain('Sent from the simulated wallet');
});

test('beside the steps an address is there only to compare, and that of a simulated request is never whole', async () => {
  for (const name of ['found', 'other-open-real', 'other-open-late', 'expired', 'paid-settled', 'part-real', 'simulated-request']) {
    const s = await SCENES[SHOWN[name]!.scene]();
    if (s.link.at !== 'ok') throw new Error('no request');
    const html = htmlOf(screenOf(s, SHOWN[name])).html;
    const asked = html.slice(html.indexOf('class="pay-asked"'), html.indexOf('class="pay-now"'));
    expect(asked, name).not.toContain('Copy the');
    const isWhole = !s.simulated && name !== 'simulated-request';
    expect(wordsIn(asked).replaceAll(/\s/g, '').includes(s.link.invoiceAddress), name).toBe(isWhole);
  }
});

test('whoever has seen the steps is asked first: no address, no amount to copy, nothing gold, and three answers', async () => {
  const words = await openly('other-asks');
  expect(words).toMatch(/Have you sent it already\?.*If the other wallet has sent it, say so below, and do not pay again\..*look in the other wallet first/s);
  const there = await buttons('other-asks-real');
  expect(there).toEqual(expect.arrayContaining(['Not yet, show me the steps', 'I have sent it', 'I sent nothing from there']));
  expect(there.filter((b) => b.startsWith('Copy the'))).toEqual([]);
  expect(seenOf(htmlOf(screenOf(await SCENES['other-asks']())).html)).not.toContain('data-kind="gold"');
  // Too late for the steps: the reason in their place.
  expect(await buttons('other-asks-late')).not.toContain('Not yet, show me the steps');
  expect(await openly('other-asks-late')).toContain('This request has expired');
  expect(await openly('other-asks-loading')).toMatch(/Have you sent it already\?.*do not pay again/s);
});

test('a page that has stopped looking has the button that it speaks of', async () => {
  for (const name of ['other-open-limit', 'other-unsaved-limit', 'other-limit'] as const) {
    expect(await openly(name), name).toContain('Press Check again');
    expect((await buttons(name)).filter((b) => b.startsWith('Check again')), name).toHaveLength(1);
  }
});

test('BNB Chain cannot be read while the steps are open: one sentence about it, and no press that is not there', async () => {
  const words = await openly('other-open-unread');
  expect(words).toContain('It is read again in a moment.');
  expect(words).toContain('The steps are shown again once BNB Chain can be read.');
  expect(words).not.toContain('Try again');
});

test('after a refund: when to pay again, and that it is no longer possible', async () => {
  expect(await openly('other-said')).toMatch(/Pay again only if it was refunded there.*Nothing was sent, or it was refunded/s);
  for (const [name, why] of [['other-said-short', 'expires too soon to be paid again'], ['other-said-late', 'This request has expired']] as const) {
    const words = await openly(name);
    expect(words, name).not.toContain('Pay again only if');
    expect(words, name).toContain(why);
    expect(words, name).toContain('ask the payee for a new request');
  }
  // A payer whose payment came back can confirm this without saying anything untrue.
  expect(htmlOf(screenOf(await SCENES['other-said']())).words).toContain('The other wallet sent nothing for this request, or it says that the payment was refunded');
});

test('too late for this way: the reason and no address, and the word of the payer is still taken', async () => {
  const words = await openly('other-open-late');
  expect(words).toContain('Less than 30 minutes are left');
  expect(words).toContain('say so below');
  expect(await buttons('other-open-late')).not.toContain('Copy the amount');
  expect(htmlOf(screenOf(await SCENES['other-open-late']())).html).not.toContain('pay-target');
});

test('after the word of the payer: what this page cannot see, what not to do, and the way back folded', async () => {
  const words = await openly('other-said');
  expect(words).toMatch(/Do not pay again.*This page cannot see the other wallet.*Read its status in the other wallet/s);
  expect(words).toContain('Nothing was sent, or it was refunded');
  expect(words).not.toContain('The other wallet sent nothing');
  expect(await buttons('other-said')).toContain('Take it back');
  expect(await openly('other-not-taken-back')).toMatch(/Not taken back.*BNB Chain could not be read just now/s);
  expect(await openly('other-unsaved')).toMatch(/Keep this page open.*Not stored yet/s);
  expect(await buttons('other-unsaved')).not.toContain('Back to Noir Wallet');
});

test('while the views for another wallet are not there, what matters most stands there all the same', async () => {
  expect(await openly('other-open-loading')).toMatch(/Pay from another Zcash wallet.*This part of the page is being loaded/s);
  expect(await openly('other-said-failed')).toMatch(/Do not pay again.*This part of the page could not be loaded/s);
  expect(await buttons('other-said-failed')).not.toContain(THERE);
});

test('a part has arrived: it is said before the word can be taken back', async () => {
  const { words } = htmlOf(screenOf(await SCENES['other-part']()));
  expect(words.replaceAll('\u00a0', ' ')).toMatch(/Nothing was sent, or it was refunded12\.00 of 48\.50 USDT are at the address of this request already/);
});

test('once all is there the payer finds the receipt, in words for a payer', async () => {
  for (const name of ['other-arrived', 'other-more', 'other-settled', 'paid-waits', 'paid-settled'] as const) expect(await buttons(name), name).toContain('Find the receipt');
  expect(await openly('other-more')).toContain('60.00 USDT came, and the request asked for 48.50 USDT. All of it goes to the payee.');
  const none = htmlOf(screenOf(await SCENES['other-settled'](), SHOWN['other-settled-none'])).words;
  expect(none).toContain('The USDT has arrived all the same.');
  expect(none).toContain('A payment of another amount, or in parts, has no receipt.');
  expect(none).not.toContain('Ask the payer');
  // More than was asked for: that there may be no receipt is said before the search.
  expect(await openly('other-more')).toMatch(/Only a payment of exactly 48\.50 USDT has a receipt\.Find the receipt/);
  expect(await openly('other-arrived')).not.toContain('Only a payment of exactly');
  expect(await openly('other-arrived')).toContain('Whoever has the receipt can do it too.');
});

test('a search that was not loaded asked nobody, and says so to the payer as well', async () => {
  const words = await openly('other-settled-not-loaded');
  expect(words).toContain('Could not check');
  expect(words).toContain('The search could not be loaded. Look at your connection, then try again.');
  expect(words).not.toContain('gave no complete answer');
});

test('a shielded address is not named as shielded where another wallet may have made one public', async () => {
  const way = async (name: keyof typeof SCENES): Promise<string> => /Stays shielded.*?This page never/s.exec(await openly(name))?.[0] ?? '';
  expect(await way('found')).toContain('Shielded address');
  for (const name of ['other-open', 'other-said', 'other-settled', 'paid-settled'] as const) expect(await way(name), name).not.toContain('Shielded address');
  expect(await way('settled')).toContain('Shielded address');
});

test('what a service answered is folded', async () => {
  const { chain } = await SCENES.unread();
  if (chain.at !== 'unread') throw new Error(chain.at);
  expect(await openly('unread')).toContain('BNB Chain could not be read');
  expect(await openly('unread')).not.toContain(chain.text);
  expect(htmlOf(screenOf(await SCENES.unread())).words).toContain(chain.text);
});

test('who has no wallet can try the simulation from the sheet, in a tab of its own, and reads that it does not pay this request', async () => {
  for (const name of ['absent', 'absent-phone', 'absent-other-browser'] as const) {
    const shown = name === 'absent' ? undefined : SHOWN[name];
    const { html } = htmlOf(screenOf(await SCENES.absent(), shown));
    const sheet = html.slice(html.indexOf('class="sheet-head'), html.indexOf('class="row action"'));
    const way = new RegExp(`<a[^>]*href="${SIMULATION.href}"[^>]*>${SIMULATION.text}</a>`).exec(sheet)?.[0];
    expect(way, name).toContain('data-kind="outline"');
    expect(way, name).toContain('target="_blank"');
    expect(wordsIn(sheet).replaceAll('\u00a0', ' '), name).toContain('It does not pay this request.');
  }
  expect(await openly('found')).not.toContain('It does not pay this request.');
});

test('a price far above the market: what it costs elsewhere stands beside what the route asks, and nobody is told that the price moved', async () => {
  const s = await SCENES['ask-market']();
  if (s.pay.at !== 'ask-price' || !s.pay.market) throw new Error('nothing was asked about the market');
  const words = await openly('ask-market');
  expect(words).toContain(s.pay.market.text.replaceAll('\u00a0', ' '));
  expect(words).toContain('Nothing was sent.');
  expect(words).not.toContain('The price moved');
  expect(await openly('ask-price')).toContain('The price moved');
});

test('an answer that the route did not sign: no amount before the press, and nothing sent after it', async () => {
  expect(await openly('quote-unsigned')).toContain('The signature of the route does not fit its answer, so the amount is not used.');
  expect(await openly('signature')).toMatch(/Not sent.*The signature of the route could not be checked, so nothing was sent/s);
  // Said where the amount would stand, before anything is shielded or pressed for a payment that cannot start here.
  expect(await openly('signature-old-browser')).toMatch(/No amount.*This browser is too old to check the signature of the route/s);
});

test('what the payer should know about the amounts stands under the steps', async () => {
  expect(await openly('sent-less')).toMatch(/This transaction pays [\d.]+ ZEC, the route asked for [\d.]+ ZEC/);
  expect(await openly('arrived-more')).toMatch(/This request received [\d.]+ USDT, and it asked for [\d.]+ USDT/);
  expect(await openly('settled-more')).toMatch(/The payee got [\d.]+ USDT, the request asked for/);
  expect(await openly('settled')).not.toMatch(/asked for/);
});

test('no history seen is said about Zcash alone, with what is true of every address', async () => {
  const words = await openly('ready');
  expect(words).toContain(LINKED.noHistory);
  expect(words).toContain(LINKED.sameAddress);
  expect(await openly('not-shielded')).toContain(LINKED.shielding);
});

test('ZEC that is not shielded: what the press does stands there before it, and also what everyone can see of it', async () => {
  const before = await openly('not-shielded');
  expect(before).toContain('Shield it first, then pay from here');
  expect(before).toContain('moves all transparent ZEC of this account');
  expect(before).toContain('Everyone can see that this address did so, and how much it was');
  expect(await openly('shield-declined')).toContain('nothing moved');
  expect(await openly('shielding')).toContain('This page looks again by itself');
  expect(await openly('ready')).not.toContain('Shield it');
});

test('a payer can sign once the payment has arrived, and the signed link is there after it', async () => {
  const words = async (name: keyof typeof SCENES): Promise<string> => htmlOf(screenOf(await SCENES[name]())).words;
  for (const name of ['sent', 'seen', 'converting', 'refunded', 'failed'] as const) expect(await words(name), name).not.toContain('Show that you paid');
  for (const name of ['delivered', 'settled'] as const) expect(await words(name), name).toContain('Sign the receipt');
  // The page is made anew when the payment is settled: what was typed stays, and the part stays open.
  const typed = htmlOf(screenOf(await SCENES.settled(), SHOWN['settled-note'])).html;
  expect(typed).toMatch(/<details[^>]*open[^>]*>\s*<summary>(?:(?!<\/summary>).)*Show that you paid/s);
  expect(typed).toMatch(/(value="|>)Order 47["<]/);
  expect(await words('sign-asked')).toContain('Answer in the wallet window');
  expect(await words('signed')).toContain('Copy the signed receipt link');
  expect(await words('signed')).not.toContain('Sign the receipt in your wallet');
});
