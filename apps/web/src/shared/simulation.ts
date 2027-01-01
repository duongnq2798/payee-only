// The way from a real page to the simulation: one address and one name for it, wherever it stands. And the ways in from the
// landing page.
import { DEPLOYED } from '../ground/deployment.ts';
import { pathOf } from '../pages.ts';

export const SIMULATION = { href: pathOf('demo/new'), text: 'Try it without a wallet' } as const;

export const REAL = { href: pathOf('new'), text: 'Request a payment' } as const;
/** The first is the gold button of the landing page. Without the contracts nobody can fix the terms of a real request, so the simulation leads. */
export const WAYS_IN = DEPLOYED === null ? ([SIMULATION, REAL] as const) : ([REAL, SIMULATION] as const);
