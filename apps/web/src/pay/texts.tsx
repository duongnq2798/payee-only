// How this page sets small print, and the two amounts of a payment side by side.
import type { ReactNode } from 'react';
import { ROUTE_STATUS_PAGE } from '../ground/links.ts';
import { Amount, Facts, Link } from '../kit/index.ts';

export const Small = ({ children }: { children: ReactNode }) => <p className="max-w-text text-small text-ink-2">{children}</p>;

export const RouteStatus = () => (
  <Link href={ROUTE_STATUS_PAGE} away>
    Status page of the route
  </Link>
);

interface ExchangeProps {
  /** What the ZEC side is called: "You send". */
  name?: string;
  /** The number, or what stands in its place. */
  zec: ReactNode;
  /** What stands there is a sentence and no number. */
  words?: boolean;
  usdt: ReactNode;
}
/** What leaves and what arrives. */
export const Exchange = ({ name = 'You send', zec, words, usdt }: ExchangeProps) => (
  <Facts
    as="columns"
    facts={[
      { name, value: words ? <span className="block text-body">{zec}</span> : <Amount size="lead" value={zec} unit="ZEC" token="zec" /> },
      { name: 'The payee receives exactly', value: <Amount size="lead" value={usdt} unit="USDT" token="usdt" /> },
    ]}
  />
);
