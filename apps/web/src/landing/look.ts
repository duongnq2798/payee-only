// The rules of the app about the fields of the example, and the address that follows from them. It is loaded when somebody
// touches the example.
import { checkDraft, type Draft } from '@payeeonly/session';
import { invoiceAddress } from '@zecpay/core';
import type { Hex } from 'viem';
import { DEPLOYMENT } from '../ground/deployment.ts';
import type { Looked, Typed } from './hero.ts';

/** The clock of the example. The static HTML and the simulation start from the same moment, whenever somebody looks. */
export const START = Date.UTC(2027, 0, 4, 9);
/** Real requests get 32 random bytes. The example keeps one salt, so the address on the first view is the one that is paid. */
export const SALT: Hex = `0x${'51'.repeat(32)}`;

export const draftOf = ({ expiry, ...rest }: Typed): Draft => ({ ...rest, expiry: Date.parse(`${expiry}Z`) / 1000 });

export function look(typed: Typed): Looked {
  const { problems, reference, terms } = checkDraft(draftOf(typed), { now: START, deployment: DEPLOYMENT, simulated: true });
  const said: Looked['problems'] = {};
  for (const p of problems) said[p.field] ??= p.text;
  return { problems: said, reference, amount: terms?.amount ?? null, address: terms && invoiceAddress({ ...terms, salt: SALT }, DEPLOYMENT) };
}
