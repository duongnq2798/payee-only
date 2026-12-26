import type { ReactNode } from 'react';
import { REPOSITORY, bnbTx } from '../ground/links.ts';
import { Button, Link } from '../kit/index.ts';
import { pathOf } from '../pages.ts';
import { BUILD, EXIT_CODES, HANDED_OVER, SALE_TESTS, SHOP_TESTS, SOLIDITY, VERIFY } from './facts.ts';
import { Gate } from './Gate.tsx';

/** The words of the language stand out by their weight, and by nothing else. */
const WORDS = /(\b(?:function|public|view|returns|return|bytes32|uint256|uint64|bool)\b)/;
const Solidity = ({ line }: { line: string }) =>
  line.split(WORDS).map((part, i) =>
    i % 2 === 0 ? (
      part
    ) : (
      <b key={i} className="font-medium">
        {part}
      </b>
    ),
  );

/** Line by line: what is longer than its place goes on under itself, a little further in, so that nothing is cut off. */
const CodeBlock = ({ code, solidity }: { code: string; solidity?: boolean }) => (
  <pre translate="no" className="code">
    <code>
      {code.split('\n').map((line) => (
        <span key={line}>{solidity ? <Solidity line={line} /> : line}</span>
      ))}
    </code>
  </pre>
);

const examples = (): ReadonlyArray<[name: string, text: ReactNode]> => [
  [
    'Locked sale',
    <>
      A contract hands an NFT to its buyer once the record says that the price is paid. {SALE_TESTS} tests, and <Link away href={bnbTx(HANDED_OVER)}>one real sale on BNB Chain</Link> between our own wallets.
    </>,
  ],
  ['Shop server', `A shop ships when the record says paid. No key, no webhook, no account. ${SHOP_TESTS} tests.`],
];

/** From nothing to a verdict. A clone stands in a folder with the last name of its address. */
const linesFor = (repository: string): string => [`git clone ${repository}`, `cd ${repository.split('/').at(-1)}`, ...BUILD, VERIFY].join('\n');

const Command = ({ repository }: { repository: string }) => (
  <div className="command">
    <h3 className="mb-3 text-title">Check a receipt from the command line</h3>
    <div className="rounded-plane bg-sheet shadow-light">
      <CodeBlock code={linesFor(repository)} />
      <dl className="border-t border-line-sheet px-4 py-3 text-small min-[29rem]:px-6">
        {EXIT_CODES.map(([code, meaning]) => (
          <div key={code} className="flex gap-4 py-1">
            <dt className="font-mono">{code}</dt>
            <dd>{meaning}</dd>
          </div>
        ))}
      </dl>
    </div>
    <p className="mt-4">
      <Button kind="outline" href={repository} away>
        Source code
      </Button>
    </p>
  </div>
);

export const Developers = ({ repository = REPOSITORY }: { repository?: string | null }) => (
  <section aria-labelledby="developers" className="part px-frame">
    <div className="wait">
      <div>
        <h2 id="developers" className="text-section">
          For developers
        </h2>
        <p className="part-lead mt-4">Any contract on BNB Chain can wait for a payment that comes from shielded ZEC.</p>
        <p className="mt-6 max-w-text">The contract fills in token, seller and price itself. The caller only says which request.</p>
      </div>
      <figure className="min-w-0">
        <figcaption className="mb-3 font-medium">Release something when a request is paid</figcaption>
        <CodeBlock code={SOLIDITY} solidity />
      </figure>
    </div>
    <ul className="answers">
      <li>
        <Gate open />
        <div>
          <p className="answer text-gold">true</p>
          <p>The price is with the payee. The gate opens.</p>
        </div>
      </li>
      <li>
        <Gate />
        <div>
          <p className="answer">false</p>
          <p>Nothing yet, or less than the price. It stays shut.</p>
        </div>
      </li>
    </ul>
    <ul className="worked">
      {examples().map(([name, text]) => (
        <li key={name}>
          <h3>{name}</h3>
          <p>{text}</p>
        </li>
      ))}
      <li>
        <h3>Check a receipt</h3>
        <p>
          The six checks run in the browser: <Link href={pathOf('demo/r')}>check the receipt of the example</Link>. A tool for the command line reads the same public data.
          {repository === null && ' It comes with the source code, and the repository opens with the submission.'}
        </p>
      </li>
    </ul>
    {repository !== null && <Command repository={repository} />}
  </section>
);
