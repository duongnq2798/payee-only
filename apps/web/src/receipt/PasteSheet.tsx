import { CHECK_TITLES } from '@payeeonly/session';
import type { ReactNode } from 'react';
import { DEPLOYED } from '../ground/deployment.ts';
import { Action, Beside, Button, Facts, Field, Fields, Link, Mark, Notice, Row, Sheet } from '../kit/index.ts';
import { pathOf } from '../pages.ts';

/** Who is asked for each of the six checks, in their order. */
const REAL = ['This device', 'The route, NEAR Intents', 'ZecBlock', 'Blockchair, or a Zcash node of ChainSafe', 'BNB Chain', 'BNB Chain'];
const SIMULATED = ['This device', 'The route, NEAR Intents (simulated)', 'Simulated source A', 'Simulated source B', 'BNB Chain (simulated)', 'BNB Chain (simulated)'];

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
  deployed?: string | null;
}

/** Without a receipt: a place to paste its link, and what will be looked at. */
export function PasteSheet({ simulated, typed, problem, other, onType, onOpen, beside, deployed = DEPLOYED }: PasteSheetProps) {
  const sources = simulated ? SIMULATED : REAL;
  return (
    <Beside
      text={
        <div className="grid gap-8">
          <div className="grid gap-4">
            <h1 className="text-headline">Check a receipt</h1>
            <p className="max-w-text text-lead">Whoever paid a request can send you the link to its receipt. This page asks public sources whether the payee was paid, and shows you every answer.</p>
            {!beside && (
              <p className="max-w-text">
                {deployed === null && 'The contracts are not on BNB Chain yet, so no real receipt exists. '}
                <Link href={pathOf('demo/r')}>See an example in the simulation</Link>
              </p>
            )}
          </div>
          {beside ?? (
            <Facts
              facts={[
                { name: 'You need', value: 'The receipt link' },
                { name: 'You do not need', value: 'A wallet, an account, or any ZEC' },
                { name: 'You get', value: 'Whether it was paid, on time and in full, as a page to print or file' },
              ]}
            />
          )}
        </div>
      }
    >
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
            <Button wide submit>
              Check the receipt
            </Button>
          </Action>
        </form>
        <Row>
          <h3 className="text-small text-ink-2">Six checks, and who is asked</h3>
          <ol className="mt-1 text-small">
            {Object.values(CHECK_TITLES).map((title, i) => (
              <li key={title} className="gap-x-4 border-t border-line-sheet py-2 first:border-0 @min-[29rem]:grid @min-[29rem]:grid-cols-[1fr_11rem]">
                <span className="block">{title}</span>
                <span className="block text-ink-2">{sources[i]}</span>
              </li>
            ))}
          </ol>
        </Row>
      </Sheet>
    </Beside>
  );
}
