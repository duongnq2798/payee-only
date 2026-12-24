// The numbers of the landing page are written once more in the files of the repository. Both have to say the same.
import { existsSync, readFileSync } from 'node:fs';
import { LIMITS } from '@payeeonly/session';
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
  ['survey', `In ${facts.SURVEY.hours} hours of public data on other people's payments, ${facts.SURVEY.credited} of ${facts.SURVEY.of} registered deposits`],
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
  expect(terms).toContain(`${facts.MINUTES.from} to ${facts.MINUTES.to} minutes`);
});

test('the code is the code of the examples and of the command', () => {
  expect(file('examples/README.md')).toContain(facts.SOLIDITY);
  const cli = file('packages/verify-cli/README.md');
  for (const line of [...facts.BUILD, facts.VERIFY]) expect(cli).toContain(line);
  for (const [code, meaning] of facts.EXIT_CODES) expect(cli).toMatch(new RegExp(`\\| ${code} \\| ${meaning.split(/[:,]/)[0]}`));
});

test('the method of the survey is where the page says', () => expect(existsSync(new URL(`../../../../${facts.SURVEY.method}`, import.meta.url))).toBe(true));
