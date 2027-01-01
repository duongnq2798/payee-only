import type { ReactNode } from 'react';
import type { HandedOut } from '../../scripts/checkout-files.ts';
import { CHECKOUT } from '../ground/checkout.ts';
import { REPOSITORY, docOf } from '../ground/links.ts';
import type { PageProps } from '../ground/page.ts';
import { Button, Link } from '../kit/index.ts';
import { pathOf } from '../pages.ts';
import { CodeBlock } from '../shared/CodeBlock.tsx';
import { Kept, Written } from '../shared/Kept.tsx';
import { PageFrame } from '../shared/PageFrame.tsx';
import { aroundOf } from '../shared/head.tsx';
import { Pictured } from './Pictured.tsx';
import { COPY_THEM, IN_THE_PAGE, ON_THE_SERVER, THE_ANSWER } from './snippets.ts';

/** The guide and the new example come into the public repository with its next version. Until then nothing leads to them. */
const GUIDE_IS_PUBLIC: boolean = false;

const File = ({ file: { address, sha256, kB }, children }: { file: HandedOut; children: ReactNode }) => {
  const name = address.slice(address.lastIndexOf('/') + 1);
  return (
    <li className="border-t border-line py-8">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h3 translate="no" className="font-mono [overflow-wrap:anywhere]">
          {name}
        </h3>
        <p className="text-small text-ink-2">{kB} kB</p>
      </div>
      <p className="mt-2 text-ink-2">{children}</p>
      <p className="mt-3 text-small text-ink-2">SHA-256</p>
      <p translate="no" className="font-mono text-mark break-all">
        {sha256}
      </p>
      <p className="mt-4">
        <a className="button" data-kind="outline" href={address} download>
          <span>
            Download<span className="sr-only"> {name}</span>
          </span>
        </a>
      </p>
    </li>
  );
};

const STEPS: ReadonlyArray<[title: string, text: string, ...code: string[]]> = [
  ['Copy two files', 'One goes beside your server code, the other one to the files that your site serves. Both are ES modules: the package.json of your server says "type": "module". Or build them in a copy of the repository: the bytes are the same.', COPY_THEM],
  ['Make the request on your server', 'The price comes from your own list, and the payee from your own settings. Store the payment before you show its link: without it nobody can settle the money that was sent.', ON_THE_SERVER],
  ['Put the button around the link', 'And give it an address of your own that tells the state: the second piece of code is what your server answers there. Without a script the link stands there alone and still works.', IN_THE_PAGE, THE_ANSWER],
];

const PART = (): ReadonlyArray<[name: string, text: ReactNode]> => [
  ["Ship on the server's read", <>Hand the goods over when <code className="font-mono text-small">readPayment</code> on your server says paid or overpaid, and on nothing else: not because the button says so, a buyer came back, or a transfer was seen.</>],
  ['Look at open orders yourself', 'Nobody sends you a message. A buyer can pay and close the page, so let your server read its open orders from time to time.'],
  [
    'Settle what has arrived',
    <>
      One transaction moves the money to you: by hand under <Link href={pathOf('requests')}>Your requests</Link>, or from code with <code className="font-mono text-small">settleCall</code>. Anybody can send it and pays its gas. The money can only go to the payee.
    </>,
  ],
  ['Refunds are your business', 'So are a part of the amount and a second payment: they are between you and your buyer. The contract pays nobody but the payee.'],
  ['What the buyer needs', 'Noir Wallet in desktop Chrome, or another Zcash wallet that can pay an exact amount of USDT.'],
  ['What to know first', 'The contract is tested and not audited. The pay page takes up to 500 USDT. The payment is public: amount, time and payee.'],
];

const Content = () => (
  <>
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-12 min-[60rem]:grid-cols-[minmax(0,1fr)_clamp(26rem,41vw,36rem)] min-[80rem]:gap-16">
      <div>
        <h1 className="text-headline">A payment button for your shop</h1>
        <p className="mt-4 max-w-text text-lead">Your buyer pays from shielded ZEC. You get USDT on BNB Chain, and your own server reads the contract to know that the order is paid.</p>
        <p className="mt-8">
          <Button kind="gold" href={pathOf('demo/shop')}>
            Try the example shop
          </Button>
        </p>
        <p className="mt-3 text-small text-ink-2">A simulation: no wallet, no money, no network.</p>
        <p className="mt-8 max-w-text">No account, no API key, no webhook, and no key on your server.</p>
      </div>
      <Pictured />
    </div>

    <section aria-labelledby="steps" className="mt-24">
      <h2 id="steps" className="text-section">
        Three steps
      </h2>
      <ol className="mt-8 border-b border-line">
        {STEPS.map(([title, text, ...code], i) => (
          <li key={title} className="grid grid-cols-[minmax(0,1fr)] items-start gap-x-12 gap-y-4 border-t border-line py-8 min-[60rem]:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
            <div className="grid grid-cols-[2rem_minmax(0,1fr)]">
              <span aria-hidden="true" className="text-title text-ink-2">
                {i + 1}
              </span>
              <div>
                <h3 className="text-title">{title}</h3>
                <p className="mt-2 max-w-text text-ink-2">{text}</p>
              </div>
            </div>
            <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
              {code.map((c) => (
                <CodeBlock key={c} code={c} />
              ))}
            </div>
          </li>
        ))}
      </ol>
    </section>

    <section aria-labelledby="files" className="mt-24">
      <h2 id="files" className="text-section">
        The two files
      </h2>
      <p className="mt-4 max-w-text text-ink-2">Each is whole: no package, no import. Serve them from your own site. Nothing is loaded from ours while you sell.</p>
      <ul className="mt-8 grid grid-cols-[minmax(0,1fr)] gap-x-12 border-b border-line min-[60rem]:grid-cols-2">
        <File file={CHECKOUT.button}>For your page. It opens the payment and shows what became of it. It asks your server and nobody else.</File>
        <File file={CHECKOUT.server}>For your server. It makes the request, reads its state on BNB Chain, and says how to settle it.</File>
      </ul>
    </section>

    <section aria-labelledby="part" className="mt-24">
      <h2 id="part" className="text-section">
        Your part
      </h2>
      <ul className="shops-part">
        {PART().map(([title, text]) => (
          <li key={title}>
            <h3>{title}</h3>
            <p className="max-w-text">{text}</p>
          </li>
        ))}
      </ul>
      {REPOSITORY !== null && GUIDE_IS_PUBLIC && (
        <p className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
          <Button kind="outline" href={docOf('CHECKOUT')} away>
            Read all of it
          </Button>
          <Link href={`${REPOSITORY}/tree/main/examples/storefront`} away>
            A small shop to start from
          </Link>
        </p>
      )}
    </section>
  </>
);

/** For whoever runs a shop. It asks nobody and holds no session: all of it stands in the document, and in no script. */
export const ShopsPage = ({ name, band }: PageProps) => (
  <PageFrame name={name} {...aroundOf(name)} band={band}>
    {/* The condition stands here in full, as in PageFrame.tsx: the build reads it. */}
    {import.meta.env.SSR || import.meta.env.DEV ? (
      <Written id="shops">
        <Content />
      </Written>
    ) : (
      <Kept id="shops" />
    )}
  </PageFrame>
);
