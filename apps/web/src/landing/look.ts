// The rules of the app about the fields of the example, and the address that follows from them. It is loaded when somebody
// touches the example.
import { checkDraft, type Draft } from '@payeeonly/session';
import { invoiceAddress } from '@zecpay/core';
import type { Hex } from 'viem';
import { DEPLOYMENT } from '../ground/deployment.ts';
import { moment } from '../ground/format.ts';
import type { Looked, Typed } from './run.ts';

/** The clock of the example. The static HTML and the simulation start from the same moment, whenever somebody looks. */
export const START = Date.UTC(2027, 0, 4, 9);
/** Real requests get 32 random bytes. The example keeps one salt, so the address on the first view is the one that is paid.
 *  This one, because the addresses of the nearest changed terms get places in the picture that no gate covers. */
export const SALT: Hex = `0x${'e4'.repeat(32)}`;

export const draftOf = ({ expiry, ...rest }: Typed): Draft => ({ ...rest, expiry: Date.parse(`${expiry}Z`) / 1000 });

export function look(typed: Typed): Looked {
  const { problems, reference, terms } = checkDraft(draftOf(typed), { now: START, deployment: DEPLOYMENT, simulated: true });
  const said: Looked['problems'] = {};
  // The rules speak of now, and now is here a moment in the past of whoever reads it.
  for (const p of problems) said[p.field] ??= p.text.replace(/^(.*) from now\./, `In this example it is ${moment(START)}. $1 after that.`);
  return { problems: said, reference, amount: terms?.amount ?? null, address: terms && invoiceAddress({ ...terms, salt: SALT }, DEPLOYMENT) };
}
