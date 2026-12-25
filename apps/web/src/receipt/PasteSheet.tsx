import { CHECK_TITLES } from '@payeeonly/session';
import type { ReactNode } from 'react';
import { DEPLOYED } from '../ground/deployment.ts';
import { Action, Button, Facts, Field, Fields, Link, Mark, Notice, Row, Sheet } from '../kit/index.ts';
import { pathOf } from '../pages.ts';
import { CHECK_GATES, PaymentPath, type CheckId } from '../path/index.ts';

/** Who is asked for each of the six checks. */
const REAL: Record<CheckId, string> = {
  terms: 'This device',
  'zcash-a': 'ZecBlock',
  'zcash-b': 'Blockchair, or a Zcash node of ChainSafe',
  route: 'The route, NEAR Intents',
  'bnb-transfer': 'BNB Chain',
  settlement: 'BNB Chain',
};
const SIMULATED: Record<CheckId, string> = {
  terms: 'This device',
  'zcash-a': 'Simulated source A',
  'zcash-b': 'Simulated source B',
  route: 'The route, NEAR Intents (simulated)',
  'bnb-transfer': 'BNB Chain (simulated)',
  settlement: 'BNB Chain (simulated)',
};
/** The same in the picture, where a word has less room. */
const SHORT: Partial<Record<CheckId, string>> = { 'zcash-b': 'Blockchair or ChainSafe', route: 'NEAR Intents' };
const SHORT_SIMULATED: Partial<Record<CheckId, string>> = { route: 'Simulated route', 'bnb-transfer': 'Simulated chain', settlement: 'Simulated chain' };
/** Nothing is asked before there is a receipt. */
const NONE = Object.fromEntries(CHECK_GATES.map((id) => [id, 'waiting'])) as Record<CheckId, 'waiting'>;

export interface PasteSheetProps {
  simulated: boolean;
  typed: string;
  /** Why what was pasted, or what the page was opened with, is no receipt link. */
  problem: string | null;
  /** It is a link of another page, and this is where it leads: to a request, or to the receipt in the simulation. */
  other: { is: 'pay' | 'simulated'; href: string } | null;
  onType: (typed: string) => void;
  onOpen: () => void;
  beside?: ReactNode;
  /** An example, on a simulated page: then it is the first thing to press, and the main action of the page. */
  offer?: ReactNode;
  deployed?: string | null;
}

/** Without a receipt: a place to paste its link, and what will be looked at. */
export function PasteSheet({ simulated, typed, problem, other, onType, onOpen, beside, offer, deployed = DEPLOYED }: PasteSheetProps) {
  const sources = simulated ? SIMULATED : REAL;
  return (
    <div className="paste">
      <div className="paste-text">
        <h1 className="text-section">Check a receipt</h1>
        <p className="max-w-text text-lead">Whoever paid a request can send you the link to its receipt. This page asks public sources whether the payee was paid, and shows you every answer.</p>
        {offer}
        {!beside && (
          <p className="max-w-text">
            {deployed === null && 'The contracts are not on BNB Chain yet, so no real receipt exists. '}
            <Link href={pathOf('demo/r')}>See an example in the simulation</Link>
          </p>
        )}
      </div>
      <div className="paste-form">
        <Sheet title="Receipt link" state={(problem !== null || other?.is === 'simulated') && <Mark state="refused">Refused</Mark>}>
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
              onOpen();
            }}
          >
            <Row>
              <Fields>
                <Field kind="text" label="Paste the link here" hint="It has /r# in it" value={typed} onChange={onType} problem={problem} />
              </Fields>
            </Row>
            {other?.is === 'pay' && (
              <Row>
                <Notice mark="waiting" word="This is a pay link" action={<Button kind="outline" href={other.href}>Open the request</Button>}>
                  It asks for a payment and does not say whether one was made. The payer has the receipt link.
                </Notice>
              </Row>
            )}
            {other?.is === 'simulated' && (
              <Row>
                <Notice mark="refused" word="This receipt was made in a simulation" action={<Button kind="outline" href={other.href}>Open it in the simulation</Button>}>
                  No money moved, and no real service knows of it. So none was asked.
                </Notice>
              </Row>
            )}
            <Action>
              <Button kind={offer ? 'outline' : 'gold'} wide submit>
                Check the receipt
              </Button>
            </Action>
          </form>
        </Sheet>
      </div>
      <div className="paste-checks">
        <h2 className="text-title">Six checks, and who is asked</h2>
        <PaymentPath view="strip" checks={NONE} words={{ ...sources, ...(simulated ? SHORT_SIMULATED : SHORT) }} />
        <ol>
          {CHECK_GATES.map((id) => (
            <li key={id}>
              <span>{CHECK_TITLES[id]}</span>
              <span className="text-ink-2">{sources[id]}</span>
            </li>
          ))}
        </ol>
      </div>
      {beside ? (
        <div className="paste-side">{beside}</div>
      ) : (
        <div className="paste-needs">
          <Facts
            facts={[
              { name: 'You need', value: 'The receipt link' },
              { name: 'You do not need', value: 'A wallet, an account, or any ZEC' },
              { name: 'You get', value: 'Whether it was paid, on time and in full, as a page to print or file' },
            ]}
          />
        </div>
      )}
    </div>
  );
}
