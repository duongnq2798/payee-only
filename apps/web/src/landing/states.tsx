// Every state of the landing page, for /_states#landing/<name>. The snapshots are made in stages.ts.
import type { ReactNode } from 'react';
import { PageFrame } from '../shared/PageFrame.tsx';
import { staged, type State } from '../shared/staged.tsx';
import { TermsPage } from '../terms/TermsPage.tsx';
import { CheatScreen } from './Cheat.tsx';
import { Developers } from './Developers.tsx';
import { Evidence } from './Evidence.tsx';
import type { MainnetPayment } from './facts.ts';
import { LandingScreen } from './LandingScreen.tsx';
import { NotFoundPage } from './NotFoundPage.tsx';
import { CHEATS, HEROES } from './stages.ts';

const nothing = (): void => {};
const NO_ACTIONS = { touch: nothing, type: nothing, leave: nothing, select: nothing, press: nothing, check: nothing };

/** One part of the page alone, under the title of the page. */
const Part = ({ children }: { children: ReactNode }) => (
  <PageFrame name="index" bleed>
    <h1 className="px-frame pt-12 text-title">One part of the landing page</h1>
    {children}
  </PageFrame>
);

/** Ids of the example data of the design, repeated patterns that nobody can take for real ones: only the row is looked at. */
const PAYMENT: MainnetPayment = { what: 'Example row', zcashTxid: 'e1'.repeat(32), settledIn: `0x${'c3'.repeat(32)}` };

export const STATES: State[] = [
  ...HEROES.map((h) => staged(h.name, h.make, (hero) => <LandingScreen name="index" hero={hero} actions={NO_ACTIONS} />)),
  ...CHEATS.map((c) => staged(c.name, c.make, (cheat) => <Part><CheatScreen snapshot={cheat} actions={NO_ACTIONS} /></Part>)),
  { name: 'evidence-with-a-payment', element: <Part><Evidence payments={[PAYMENT]} /></Part> },
  { name: 'developers-with-the-code', element: <Part><Developers repository="https://example.org/payee-only" /></Part> },
  { name: 'terms', element: <TermsPage name="terms" /> },
  { name: 'not-found', element: <NotFoundPage name="404" /> },
];
