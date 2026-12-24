import { createReceiptSession, whatIf, type ReceiptSnapshot } from '@payeeonly/session';
import { describe, expect, test } from 'vitest';
import { forge, tenTimes, untouched, type Original, type Wanted } from '../../src/receipt/cheat.ts';
import { readPasted } from '../../src/receipt/pasted.ts';
import { RECEIPTS, cheated, originalOf } from '../../src/receipt/states.tsx';
import { paid, stagedWorld } from '../../src/shared/stages.ts';

const original = originalOf((await RECEIPTS.paid()).at(-1) as ReceiptSnapshot);
const { deployment, ports } = stagedWorld();
const make = (wanted: Wanted) => forge(original, wanted, { deployment, origin: ports.page.origin });

describe('a receipt with one thing changed', () => {
  test.each<[string, (o: Original) => Wanted, changed: string]>([
    ['ten times the amount', tenTimes, 'amount'],
    ['one hundredth more', () => ({ change: 'amount', typed: '48.51' }), 'amount'],
    ['another payee', () => ({ change: 'payee' }), 'payee'],
    ['a later expiry', () => ({ change: 'expiry' }), 'expiry'],
  ])('%s: another address, and a check of the product refuses it', async (_, wanted, changed) => {
    const before = JSON.stringify(original, (_k, v: unknown) => (typeof v === 'bigint' ? `${v}` : v));
    const { forged, seen } = await cheated(wanted);
    if (forged.at !== 'changed') throw new Error(forged.at);
    const { terms } = original;
    expect(Object.keys(terms).filter((k) => terms[k as keyof typeof terms] !== forged.terms[k as keyof typeof terms])).toEqual([changed]);
    expect(forged.invoiceAddress).not.toBe(original.invoiceAddress);
    const check = seen.at(-1)?.check;
    if (check?.at !== 'done') throw new Error('not done');
    expect(check.result.verdict.code).toBe('NOT_VERIFIABLE');
    const why = check.words.checks.find((c) => c.id === check.words.why?.check);
    expect(why).toMatchObject({ id: 'route', status: 'fail' });
    expect(JSON.stringify(original, (_k, v: unknown) => (typeof v === 'bigint' ? `${v}` : v))).toBe(before);
  });
  test('with the route away nothing is refused: it could not be checked', async () => {
    const { seen } = await cheated(tenTimes, 'route-unreachable');
    const check = seen.at(-1)?.check;
    expect(check?.at === 'done' && check.words.checks.some((c) => c.status === 'fail')).toBe(false);
  });
  test('the same amount in other digits is no change', () => {
    expect(make(untouched(original))).toEqual({ at: 'same' });
    expect(make({ change: 'amount', typed: ' 48.5 ' })).toEqual({ at: 'same' });
  });
  test.each(['', '1,000', '-5', '1e9', '0x10', 'fifty', '1.0000000000000000001'])('"%s" is no amount', (typed) => expect(make({ change: 'amount', typed })).toMatchObject({ at: 'problem', text: expect.stringContaining('Type an amount') as string }));
  test('terms that no request can have are refused with the sentence of the session', () => expect(make({ change: 'amount', typed: '0' })).toEqual({ at: 'problem', text: 'The amount in this link cannot be used.' }));
});

describe('what somebody pastes', async () => {
  const p = await paid();
  const read = (typed: string) => readPasted(typed, p.at);
  const hash = (link: string) => new URL(link).hash;
  test('a receipt link, also broken into lines or only its end', () => {
    const expected = { at: 'receipt', href: `/demo/r${hash(p.receiptLink)}`, simulated: true };
    for (const typed of [p.receiptLink, `  ${p.receiptLink}\n`, p.receiptLink.replace(/(.{40})/g, '$1\n '), hash(p.receiptLink)]) expect(read(typed)).toEqual(expected);
  });
  test('what was made in the simulation leads there, from every page and whatever address stands before it', () => {
    const real = { ...p.at, ports: { ...p.at.ports, simulated: false } };
    for (const typed of [p.receiptLink, hash(p.receiptLink), `https://payee.example/r${hash(p.receiptLink)}`]) {
      for (const world of [p.at, real]) expect(readPasted(typed, world)).toMatchObject({ href: expect.stringMatching(/^\/demo\/r#/) as string, simulated: true });
    }
    expect(readPasted(hash(p.facts.payLink), real)).toMatchObject({ at: 'pay', href: expect.stringMatching(/^\/demo\/pay#/) as string });
  });
  test('a real receipt leads to the page that asks the real services', () => {
    const { deployment, ports } = p.at;
    const receipt = createReceiptSession({ link: p.receiptLink, deployment, ports }).getSnapshot().link;
    if (receipt.at !== 'ok') throw new Error('no receipt');
    const { receiptLink } = whatIf(receipt, { reference: 'Server rent, January' }, { deployment, origin: ports.page.origin });
    expect(read(receiptLink)).toEqual({ at: 'receipt', href: `/r${hash(receiptLink)}`, simulated: false });
  });
  test('a pay link is no receipt, and leads to its request', () => expect(read(p.facts.payLink)).toEqual({ at: 'pay', href: `/demo/pay${hash(p.facts.payLink)}` }));
  test.each<[string, string]>([
    ['nothing', '  \n'],
    ['a link that was cut', p.receiptLink.slice(0, -20)],
    ['a pay link that was cut', p.facts.payLink.slice(0, -20)],
  ])('%s is refused with a sentence', (_, typed) => expect(read(typed)).toMatchObject({ at: 'refused', text: expect.stringMatching(/^[A-Z].*\.$/) as string }));
  test.each(['the receipt for January', p.facts.invoiceAddress, 'https://payee.example/r'])('"%s" is not called a link of another version', (typed) => expect(read(typed)).toMatchObject({ at: 'refused', text: expect.stringMatching(/^This is not a receipt link/) as string }));
});
