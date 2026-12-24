import { describe, expect, test } from 'vitest';
import { Failure, Stopped } from '../../src/ground/failure.tsx';
import { PAGES } from '../../src/pages.ts';
import { htmlOf } from '../kit/html.ts';

describe.each(PAGES)('the screen of a failure on $path', ({ name, simulated }) => {
  const { words, one } = htmlOf(<Stopped page={name} />);
  test('speaks of a payment on the payment page only', () => expect(/paying|payment|wallet's activity/.test(words)).toBe(name === 'pay'));
  test('keeps the band of the simulation', () => expect(words.startsWith('Simulation. No wallet, no money, no network.')).toBe(simulated));
  test('has a way on', () => {
    expect(one('a').attributes.get('href')).toBe('/');
    expect(one('button').after).toBe('Reload the page');
  });
});

test('nothing of it shows as long as the page works', () => {
  expect(htmlOf(<Failure page="pay">works</Failure>).html).toBe('works');
});
