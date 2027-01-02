import type { ReceiptSnapshot } from '@payeeonly/session';
import type { PageProps } from '../ground/page.ts';
import { Holding } from '../kit/index.ts';
import { PageFrame } from '../shared/index.ts';
import { aroundOf } from '../shared/head.tsx';
import { Bridge, Stamp } from './Bridge.tsx';
import { Deposits } from './Deposits.tsx';
import { Ours } from './Ours.tsx';
import { isOld, lastOf, type Pulse, type Reading } from './pulse.ts';
import type { Head } from './read.ts';
import { Receipts } from './Receipts.tsx';

interface LiveScreenProps extends Pick<PageProps, 'name'> {
  pulse: Pulse;
  receipts: ReadonlyArray<ReceiptSnapshot | null>;
  now: number | null;
}

const Newest = ({ chain, who, like, reading, now }: { chain: string; who: string; like: string; reading: Reading<Head>; now: number | null }) => (
  <div data-old={isOld(reading, now) || undefined}>
    <dt>{chain}</dt>
    <dd>
      <span className="newest-block">{lastOf(reading)?.value.height.toLocaleString('en-US') ?? <Holding like={like} name="Not read yet" />}</span>
      <Stamp reading={reading} now={now} who={who} />
    </dd>
  </div>
);

export const LiveScreen = ({ name, pulse, receipts, now }: LiveScreenProps) => (
  <PageFrame name={name} {...aroundOf(name)}>
    <div className="live">
      <header className="live-head">
        <div>
          <h1 className="text-section">Proof, live from both chains</h1>
          <p>Real payments on mainnet, paid from shielded ZEC. Your browser checks them now, and reads the other numbers from public services while you look. What we measured earlier carries its date.</p>
        </div>
        <dl className="newest">
          <Newest chain="Newest Zcash block" who="ZecBlock" like="3,723,268" reading={pulse.zcash} now={now} />
          <Newest chain="Newest BNB Chain block" who="BNB Chain" like="141,923,380" reading={pulse.bnb} now={now} />
        </dl>
      </header>
      <Receipts receipts={receipts} />
      <Bridge reading={pulse.bridge} now={now} />
      <Ours />
      <Deposits />
    </div>
  </PageFrame>
);
