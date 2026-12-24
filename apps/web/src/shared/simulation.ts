// The way from a real page to the simulation: one address and one name for it, wherever it stands.
import { pathOf } from '../pages.ts';

export const SIMULATION = { href: pathOf('demo/new'), text: 'Try it without a wallet' } as const;
