// The numbers of the landing page are written once more in the files of the repository. Both have to say the same.
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { LIMITS, MARKET } from '@payeeonly/session';
import { expect, test } from 'vitest';
import * as facts from '../../src/landing/facts.ts';

const file = (name: string): string => readFileSync(new URL(`../../../../${name}`, import.meta.url), 'utf8').replaceAll('\r', '');
const README = file('README.md');
const count = (n: number): string => n.toLocaleString('en-US');

test.each([
  ['contracts', `| Contracts | ${facts.CONTRACT_TESTS} tests pass; ${facts.FORK_TESTS} of them run on a fork`],
  ['changes', `${facts.CODE_CHANGES} single changes to the code were each caught`],
  ['library', `| Library | ${count(facts.LIBRARY_TESTS)} tests pass`],
  ['app', `| App without its screens | ${count(facts.APP_TESTS)} tests pass`],
  ['defects', `found ${facts.DEFECTS} defects, all fixed`],
  ['survey', `In ${facts.SURVEY.hours} hours ${facts.SURVEY.of} deposits to one-time addresses of the kind our payments use came only from shielded pools. The bridge took ${facts.SURVEY.credited} of them in full`],
  ['sale', `when the record says paid: ${facts.SALE_TESTS} tests`],
  ['shop', `without a key: ${facts.SHOP_TESTS} tests`],
])('README.md says the same: %s', (_, sentence) => expect(README).toContain(sentence));

test('the app asks again at the same step of the price', () => expect(facts.ASKED_AGAIN_PERCENT).toBe(Number(LIMITS.priceMovePercent) - 100));

test('docs/TERMS.md says the same', () => {
  const terms = file('docs/TERMS.md');
  expect(terms).toContain(`the route charges ${facts.ROUTE_WITHOUT_KEY_PERCENT}% more because this site uses it without a key`);
  expect(terms).toContain(`a margin of ${facts.MARGIN_PERCENT}%`);
  expect(terms).toContain(`more than ${facts.ASKED_AGAIN_PERCENT}% higher`);
  expect(terms).toContain(`More than ${facts.REFUSED_PERCENT}% higher is refused`);
  expect(terms).toContain(`took ${facts.MINUTES.from} to ${facts.MINUTES.to} minutes after the Zcash block. Allow ${facts.MINUTES.allow} minutes.`);
  expect(terms).toContain(`more than ${MARKET.askPercent - 100}% above the average price of ZEC on BNB Chain`);
});

test('the minutes are those of the payments on the page', () => {
  const seconds = facts.PAYMENTS.map((p) => p.seconds);
  expect([Math.floor(Math.min(...seconds) / 60), Math.ceil(Math.max(...seconds) / 60)]).toEqual([1, 3]);
});

test('the code is the code of the examples and of the command', () => {
  expect(file('examples/README.md')).toContain(facts.SOLIDITY);
  const cli = file('packages/verify-cli/README.md');
  for (const line of [...facts.BUILD, facts.VERIFY]) expect(cli).toContain(line);
  for (const [code, meaning] of facts.EXIT_CODES) expect(cli).toMatch(new RegExp(`\\| ${code} \\| ${meaning.split(/[:,]/)[0]}`));
});

test('every payment on the page passed our verifier, and README.md names it', () => {
  const verified = ['app/verify-', 'g1/verify-', 'sale/sale-'].flatMap((start) => {
    const [folder, name] = start.split('/') as [string, string];
    return readdirSync(new URL(`../../../../evidence/${folder}`, import.meta.url)).filter((f) => f.startsWith(name)).map((f) => `${folder}/${f}`);
  });
  expect(facts.PAYMENTS.map((p) => p.checkedIn).toSorted()).toEqual(verified.toSorted());
  for (const p of facts.PAYMENTS) {
    const evidence = file(`evidence/${p.checkedIn}`);
    for (const said of ['PAID_ON_TIME_SHIELDED', p.zcashTxid, p.settledIn]) expect(evidence).toContain(said);
    const [, came, sent] = /amount reached at (\d+) \(on time\); Zcash block time (\d+) in order/.exec(evidence) ?? [];
    expect(p.seconds).toBe(Number(came) - Number(sent));
    // The address of the app in a link differs from run to run; what is checked stands after the #.
    expect((JSON.parse(evidence) as { receiptLink: string }).receiptLink.split('#')[1]).toBe(p.receipt);
    for (const id of [p.zcashTxid, p.settledIn]) expect(README).toContain(id);
  }
});

test('the real sale was handed over by the contract, in the transaction that the page links', () => {
  const sale = JSON.parse(file(`evidence/${facts.PAYMENTS.find((p) => p.checkedIn.startsWith('sale/'))?.checkedIn}`)) as { simulated: boolean; handedOver: { tx: string } };
  expect(sale.simulated).toBe(false);
  expect(sale.handedOver.tx).toBe(facts.HANDED_OVER);
});

test('the method of the survey is where the page says', () => expect(existsSync(new URL(`../../../../${facts.SURVEY.method}`, import.meta.url))).toBe(true));
