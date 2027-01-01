import type { ReactNode } from 'react';
import { REPOSITORY, bnbTx } from '../ground/links.ts';
import { Button, Folded, Link } from '../kit/index.ts';
import { pathOf } from '../pages.ts';
import { CodeBlock } from '../shared/CodeBlock.tsx';
import { PicturedUnpaid } from '../shops/Pictured.tsx';
import { HANDED_OVER, SALE_TESTS, SHOP_TESTS, SOLIDITY } from './facts.ts';

/** Where it is described: how it is built and called, and what it answers. */
const Command = () => (REPOSITORY === null ? 'A tool for the command line' : <Link away href={`${REPOSITORY}/tree/main/packages/verify-cli`}>A tool for the command line</Link>);

/** A function: a value of the module would stay in the bundle of the browser (Kept.tsx). */
const ways = (): ReadonlyArray<[name: string, text: ReactNode]> => [
  [
    'Locked sale',
    <>
      A contract hands an NFT to its buyer once the record says that the price is paid. {SALE_TESTS} tests, and <Link away href={bnbTx(HANDED_OVER)}>one real sale on BNB Chain</Link> between our own wallets.
    </>,
  ],
  ['Shop server', `A shop ships when the record says paid. No key, no webhook, no account. ${SHOP_TESTS} tests.`],
  [
    'Check a receipt',
    <>
      The six checks run in the browser: <Link href={pathOf('demo/r')}>check the receipt of the example</Link>. <Command /> reads the same public data.
    </>,
  ],
];

export const Developers = () => (
  <section aria-labelledby="developers" className="scene">
    <div className="wait px-frame">
      <h2 id="developers" className="text-section">
        Any contract on BNB Chain can wait for a payment that comes from shielded ZEC
      </h2>
      <figure>
        <figcaption className="font-medium">Release something when a request is paid</figcaption>
        <CodeBlock code={SOLIDITY} solidity />
      </figure>
      <div>
        <p>BNB Chain keeps what was paid for which request.</p>
        <p>The contract fills in token, seller and price itself. The caller only says which request.</p>
        {REPOSITORY !== null && (
          <p>
            <Link away href={REPOSITORY}>
              Source code
            </Link>
          </p>
        )}
      </div>
    </div>
    <div className="answers px-frame">
      <svg className="gold-area" aria-hidden="true">
        <rect width="100%" height="100%" />
      </svg>
      <ul>
        <li>
          <p className="answer">true</p>
          <p>The price is with the payee. The gate opens.</p>
        </li>
        <li>
          <p className="answer">false</p>
          <p>Nothing yet, or less than the price. It stays shut.</p>
        </li>
      </ul>
    </div>
    <div className="ways px-frame">
      <h3 className="text-section">A payment button for your shop</h3>
      <PicturedUnpaid />
      <div>
        <p>Your buyer pays from shielded ZEC, you get USDT on BNB Chain. Your own server reads the contract to know it is paid.</p>
        <p>
          <Button kind="outline" href={pathOf('shops')}>
            For shops
          </Button>
        </p>
        <Folded title={<h3>More for developers</h3>}>
          <ul>
            {ways().map(([name, text]) => (
              <li key={name}>
                <h4>{name}</h4>
                <p>{text}</p>
              </li>
            ))}
          </ul>
        </Folded>
      </div>
    </div>
  </section>
);
