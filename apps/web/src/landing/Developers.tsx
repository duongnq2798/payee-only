import type { ReactNode } from 'react';
import { REPOSITORY } from '../ground/links.ts';
import { Button } from '../kit/index.ts';
import { pathOf } from '../pages.ts';
import { BUILD, EXIT_CODES, SALE_TESTS, SHOP_TESTS, SOLIDITY, VERIFY } from './facts.ts';
import { Section } from './Section.tsx';

/** The words of the language stand out by their weight, and by nothing else. */
const WORDS = /(\b(?:function|public|view|returns|return|bytes32|uint256|uint64|bool)\b)/;
const Solidity = ({ code }: { code: string }) =>
  code.split(WORDS).map((part, i) =>
    i % 2 === 0 ? (
      part
    ) : (
      <b key={i} className="font-medium">
        {part}
      </b>
    ),
  );

/** Wide code scrolls in its own place, by keyboard as well. */
const CodeBlock = ({ name, children }: { name: string; children: ReactNode }) => (
  <div translate="no" role="region" aria-label={name} tabIndex={0} className="overflow-x-auto p-4 min-[29rem]:p-6">
    <pre className="font-mono text-small">
      <code>{children}</code>
    </pre>
  </div>
);

const EXAMPLES: ReadonlyArray<[name: string, text: string]> = [
  ['Locked sale', `A contract that holds an NFT for sale. Anyone can hand it to the buyer once the record says that the price is paid. ${SALE_TESTS} tests.`],
  ['Shop server', `A shop that gives each sale its pay link and ships when the record says paid. No key, no webhook, no account. ${SHOP_TESTS} tests.`],
];

/** From nothing to a verdict. A clone stands in a folder with the last name of its address. */
const linesFor = (repository: string): string => [`git clone ${repository}`, `cd ${repository.split('/').at(-1)}`, ...BUILD, VERIFY].join('\n');

const Command = ({ repository }: { repository: string }) => (
  <div className="min-w-0">
    <h3 className="mb-3 text-title">Check a receipt from the command line</h3>
    <div className="rounded-sheet bg-sheet">
      <CodeBlock name="The commands that check a receipt">{linesFor(repository)}</CodeBlock>
      <dl className="border-t border-line-sheet px-4 py-3 text-small min-[29rem]:px-6">
        {EXIT_CODES.map(([code, meaning]) => (
          <div key={code} className="flex gap-4 py-1">
            <dt className="font-mono">{code}</dt>
            <dd>{meaning}</dd>
          </div>
        ))}
      </dl>
    </div>
  </div>
);

const InTheBrowser = () => (
  <div>
    <h3 className="text-title">Check a receipt</h3>
    <p className="mt-3 max-w-text">The six checks run in the browser. A tool for the command line reads the same public data. It comes with the source code.</p>
    <p className="mt-4">
      <Button kind="outline" href={pathOf('demo/r')}>
        Check the receipt of the example
      </Button>
    </p>
  </div>
);

export const Developers = ({ repository = REPOSITORY }: { repository?: string | null }) => (
  <Section dark title="For developers" lead="Any contract on BNB Chain can wait for a payment that comes from shielded ZEC.">
    <div className="grid gap-x-12 gap-y-8 min-[60rem]:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
      <div className="grid min-w-0 content-start gap-8">
        <div className="min-w-0">
          <h3 className="mb-3 text-title">Release something when a request is paid</h3>
          <div className="rounded-sheet bg-sheet">
            <CodeBlock name="Solidity: is a request paid">
              <Solidity code={SOLIDITY} />
            </CodeBlock>
          </div>
          <p className="mt-3 max-w-text text-small text-ink-2">The contract fills in token, seller and price itself. The caller only says which request.</p>
        </div>
        {repository === null ? <InTheBrowser /> : <Command repository={repository} />}
      </div>
      <div>
        <h3 className="text-title">Two worked examples</h3>
        <dl className="mt-3 border-b border-line">
          {EXAMPLES.map(([name, text]) => (
            <div key={name} className="border-t border-line py-4">
              <dt className="font-medium">{name}</dt>
              <dd className="mt-1">{text}</dd>
            </div>
          ))}
        </dl>
        {repository === null ? (
          <p className="mt-4 text-small text-ink-2">The repository is not public yet. It opens with the submission.</p>
        ) : (
          <p className="mt-4">
            <Button kind="outline" href={repository} away>
              Source code
            </Button>
          </p>
        )}
      </div>
    </div>
  </Section>
);
