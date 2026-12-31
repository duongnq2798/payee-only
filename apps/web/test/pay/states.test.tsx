// Every state of the page as HTML: one heading for the page, one main action, no word that the product may not say.
import { LINKED } from '@payeeonly/session';
import { expect, test } from 'vitest';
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
const openly = async (name: keyof typeof SCENES): Promise<string> => {
  const { html } = htmlOf(screenOf(await SCENES[name]()));
  const seen = html.replace(/<div class="body-view" data-room.*?(?=<div tabindex="-1" class="body-view")/s, '').replace(/<\/summary>.*?<\/details>/gs, '</summary></details>');
  return wordsIn(seen).replaceAll('\u00a0', ' ');
};

test('before the press it stands there that a payment is final, and at the wallet again', async () => {
  expect(await openly('ready')).toContain('nobody can take it back');
  expect(await openly('ready-real')).toContain('nobody can take it back');
  expect(await openly('wallet')).toContain('nobody can take it back');
});

test('the estimate stays until the terms are accepted', async () => {
  const about = /You send, about([\d.]+ ZEC)/;
  const [, before] = about.exec(await openly('found')) ?? [];
  expect(before).toBeDefined();
  expect(about.exec(await openly('connected'))?.[1]).toBe(before);
  expect(await openly('ready')).not.toMatch(about);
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
