// Every row of docs/WEB.md section 3, `/new`, on snapshots that the session made, and what holds when several are true at once.
import { LIMITS } from '@payeeonly/session';
import { describe, expect, test } from 'vitest';
import { EXAMPLE } from '../../src/example/example.ts';
import { DEFAULT_DAYS, FIELDS, inDays, newView, tidy, type NewSnapshot, type NewView } from '../../src/payee/new.ts';
import { NEW, form, pressed } from '../../src/payee/stages.ts';
import { START } from '../../src/shared/stages.ts';
import { plain } from './plain.ts';

const viewOf = async (name: string): Promise<NewView> => {
  const make = NEW[name];
  if (!make) throw new Error(name);
  return newView(await make());
};
/** What stands in the place of the main action. */
const action = ({ action: a }: NewView): string => (a.at === 'copy' ? 'Copy the link' : [a.label, a.busy && 'busy', a.off && 'off'].filter(Boolean).join(', '));
const address = ({ address: a }: NewView): string => (a.at === 'missing' ? a.text : a.at);
const problems = ({ fields }: NewView): string[] => FIELDS.filter((f) => fields[f].problem !== null);

const ABSENT = 'Create the request, off';
const BOTH = 'It appears here as soon as the amount and your wallet are right.';
const ROWS: Array<[name: string, action: string, address: string, notice: string | null, standing: NewView['standing']]> = [
  ['new-static', 'Create the request', BOTH, null, null],
  ['new-empty', 'Create the request', BOTH, null, null],
  ['new-last-wallet', 'Create the request', 'It appears here as soon as the amount is right.', null, null],
  ['new-half', 'Create the request', 'It appears here as soon as your wallet is right.', null, null],
  ['new-filled', 'Create the request', 'computed', null, null],
  ['new-too-early', 'Create the request', BOTH, null, null],
  ['new-wrong', 'Create the request', 'It appears here as soon as the reference, the amount, your wallet and the expiry are right.', null, null],
  ['new-one-case', 'Create the request', 'computed', null, null],
  ['new-checking', 'Create the request, busy', 'computed', null, null],
  ['new-flagged', 'Create the request', 'computed', 'Refused', null],
  ['new-no-contract', 'Create the request', 'computed', 'Refused', null],
  ['new-unread', 'Try again', 'computed', 'Could not check', null],
  ['new-no-link', 'Try again', 'computed', 'Failed', null],
  ['new-created', 'Copy the link', 'in-use', null, null],
  ['new-created-not-kept', 'Copy the link', 'in-use', 'Not in your list', null],
  ['new-not-deployed', ABSENT, BOTH, null, 'above'],
  ['new-not-deployed-filled', ABSENT, 'computed', null, 'above'],
  ['new-deployed', 'Create the request', 'computed', null, 'action'],
  ['new-deployed-created', 'Copy the link', 'in-use', null, null],
];

test.each(ROWS)('%s', async (name, act, at, notice, standing) => {
  const v = await viewOf(name);
  expect([action(v), address(v), v.notice?.word ?? null, v.standing]).toEqual([act, at, notice, standing]);
});

describe('the fields', () => {
  test('a problem is said once the field was left or the button was pressed, and not before', async () => {
    const typing: NewSnapshot = form({ typed: { amount: '1,200' } });
    expect(problems(newView(typing))).toEqual([]);
    expect(problems(newView({ ...typing, said: ['amount'] }))).toEqual(['amount']);
    expect(problems(await viewOf('new-too-early'))).toEqual(['amount', 'payee']);
    expect(problems(await viewOf('new-wrong'))).toEqual([...FIELDS]);
  });

  test('a field that was left shows its text as the payer will see it', () => {
    const s = form({ typed: { amount: ' 48.5 ', reference: '  Server   rent, January ' } });
    if (!s.check) throw new Error('no check');
    expect(tidy(s.typed, 'amount', true, s.check).amount).toBe('48.50');
    expect(tidy(s.typed, 'reference', true, s.check).reference).toBe(EXAMPLE.reference);
    // Without a reference the mark of the simulation is all that is left, and nobody typed that.
    const none = form();
    if (!none.check) throw new Error('no check');
    expect(tidy(none.typed, 'reference', true, none.check).reference).toBe('');
  });

  test('a field with a problem stays as it was typed', () => {
    const s = form({ typed: { amount: '1,200' } });
    if (!s.check) throw new Error('no check');
    expect(tidy(s.typed, 'amount', true, s.check)).toBe(s.typed);
  });

  test('an address in one case is right, and gets a word of care. With its capital letters it needs none', async () => {
    const small = await viewOf('new-one-case');
    expect(small.careful).toMatch(/hides a wrong character/);
    expect(problems(small)).toEqual([]);
    expect(newView(form({ typed: { payee: `0x${EXAMPLE.payee.slice(2).toUpperCase()}` } })).careful).toBe(small.careful);
    expect((await viewOf('new-filled')).careful).toBeNull();
    expect((await viewOf('new-half')).careful).toBeNull();
    // What is no address at all has its own sentence.
    expect(newView(form({ typed: { payee: '0xb0ea' }, said: ['payee'] }))).toMatchObject({ careful: null, fields: { payee: { problem: expect.stringMatching(/not a BNB Chain address/) } } });
  });

  test('the wallet says that it comes from the last request for as long as it does', () => {
    const other = '0x55d398326f99059fF775485246999027B3197955';
    expect(newView(form({ lastPayee: EXAMPLE.payee })).payeeHint).toBe('From the last request');
    expect(newView(form({ lastPayee: EXAMPLE.payee, typed: { payee: other } })).payeeHint).not.toBe('From the last request');
  });
});

describe('the expiry', () => {
  test('a press gives the next full hour, and the default is that of the session', () => {
    expect(DEFAULT_DAYS * 86_400).toBe(LIMITS.defaultExpirySeconds);
    expect(inDays(1, START)).toBe('2027-01-04T11:00');
    expect(inDays(7, START)).toBe('2027-01-10T11:00');
  });

  test('where the reader is, with the day once that is another one', () => {
    const s = form({ typed: { expiry: '2027-01-05T12:00' } });
    const local = (hours: number | null): string | null => plain(newView({ ...s, ahead: hours === null ? null : hours * 3_600_000 }).local);
    expect(local(7)).toBe('19:00 where you are');
    expect(local(0)).toBe('12:00 where you are');
    expect(local(13)).toBe('01:00 on 6 Jan where you are');
    expect(local(-12.5)).toBe('23:30 on 4 Jan where you are');
    // The static HTML knows no reader, and a date that is typed in part is no moment.
    expect(local(null)).toBeNull();
    expect(newView({ ...s, typed: { ...s.typed, expiry: '' } }).local).toBeNull();
  });
});

describe('several at once', () => {
  test('fixed: no field says a problem, and the terms come from the request and not from the form', async () => {
    const s = await pressed();
    const v = newView({ ...s, typed: { ...s.typed, amount: '1,200', reference: 'another' }, said: FIELDS });
    expect(problems(v)).toEqual([]);
    expect(v.fields.amount.value).toBe('48.50');
    expect(v.fields.reference.value).toBe(EXAMPLE.reference);
    expect([v.title, v.state?.word]).toEqual(['Request', 'Terms fixed']);
  });

  test('the address on the form is the one that is fixed', async () => {
    const s = await pressed();
    expect(s.step.at === 'created' && s.step.facts.invoiceAddress).toBe(s.address);
  });

  test('a refusal ends with the next change, and leaves the address where it was', async () => {
    const s = await pressed({}, { fault: 'payee-flagged' });
    expect(newView(s).address.at).toBe('computed');
    expect(newView({ ...s, step: { at: 'form', refused: null } }).notice).toBeNull();
  });

  test('without the contracts the button is off, whatever stands in the fields, and why stands above them', async () => {
    expect(newView(form({ typed: { amount: '1,200' }, said: FIELDS, real: { deployed: false } }))).toMatchObject({ standing: 'above', action: { off: true } });
  });
});
