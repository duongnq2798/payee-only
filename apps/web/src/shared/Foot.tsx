import type { ReactNode } from 'react';
import { DEPLOYED, DEPLOYMENT } from '../ground/deployment.ts';
import { BNB_CHAIN_PAGE, NOIR_INSTALL_PAGE, REPOSITORY, ROUTE_STATUS_PAGE, ZCASH_PAGE, bnbAddress, bnbSource, docOf, navigationOf } from '../ground/links.ts';
import type { WayItem } from '../kit/frame.tsx';
import { Strokes } from '../kit/strokes.tsx';
import { PAYMENTS } from '../landing/facts.ts';
import { isSimulated, pathOf, type PageName } from '../pages.ts';
import { Crossed } from './Crossed.tsx';
import { SIMULATION } from './simulation.ts';

/** Bills of Exchange Act 1882, section 81A (docs/SPEC.md section 16). */
const NAME = 'Two strokes across a cheque with the words “account payee” mean that it is paid to the named payee and to nobody else.';

const Links = ({ items }: { items: readonly WayItem[] }) => (
  <ul>
    {items.map((i) => (
      <li key={i.href}>
        <a href={i.href} {...(i.away ? { target: '_blank', rel: 'noreferrer' } : {})}>
          {i.text}
        </a>
      </li>
    ))}
  </ul>
);

const Group = ({ name, items }: { name: ReactNode; items: readonly WayItem[] }) => (
  <div>
    <p>{name}</p>
    <Links items={items} />
  </div>
);

/** A way inside the app. It opens beside the page, which may hold what somebody typed, or a receipt; the landing page holds
 *  nothing, and a page needs no second one of itself. */
const wayFrom = (page: PageName, href: string, text: string): WayItem => ({ href, text, away: page !== 'index' && href !== pathOf(page) });
const STATUS: WayItem = { href: ROUTE_STATUS_PAGE, text: 'NEAR Intents status', away: true };
const shopsFrom = (page: PageName): WayItem => wayFrom(page, pathOf('shops'), 'For shops');
const documents = (): WayItem[] =>
  REPOSITORY === null
    ? []
    : [
        { href: docOf('USER_GUIDE'), text: 'User guide', away: true },
        { href: docOf('API'), text: 'For developers', away: true },
        { href: docOf('JUDGES'), text: 'For judges', away: true },
        { href: REPOSITORY, text: 'Source code', away: true },
      ];

/** Beside a payment stands only what somebody may need before the press. */
const Few = ({ page }: { page: PageName }) => (
  <div className="foot-few">
    <p>{NAME}</p>
    <Links items={[wayFrom(page, pathOf('terms'), 'Terms of use'), STATUS, shopsFrom(page), ...documents().filter((d) => d.text === 'User guide' || d.text === 'Source code')]} />
  </div>
);

/** What every page leads to at its end. Only the build runs this: nobody can change it, so it is in the document and in no
 *  script (Kept.tsx). */
export function Foot({ page }: { page: PageName }) {
  if (page === 'pay' || page === 'demo/pay') return <Few page={page} />;
  const simulated = isSimulated(page);
  const receipt = PAYMENTS[0]?.receipt;
  // No explorer beside a simulated payment: nobody shall look for it there.
  const contract: WayItem[] =
    DEPLOYED === null || simulated
      ? []
      : [
          { href: bnbAddress(DEPLOYMENT.factory), text: 'Contract on BNB Chain', away: true },
          { href: bnbSource(DEPLOYMENT.factory), text: 'Its verified source', away: true },
        ];
  return (
    <div className="foot">
      <div className="foot-name">
        <p className="logo">
          <Strokes />
          Payee Only
        </p>
        {/* The landing page has just said what the name means, under the strokes themselves. */}
        <p>{page === 'index' ? 'Requests in USDT on BNB Chain, paid from shielded ZEC.' : NAME}</p>
      </div>
      <nav aria-label="Foot" className="foot-ways">
        <Group name={simulated ? 'In the simulation' : 'Use it'} items={[...navigationOf(page).filter((i) => i.href !== pathOf('live')), ...(simulated ? [] : [wayFrom(page, SIMULATION.href, SIMULATION.text)])]} />
        <Group
          name="See it proven"
          items={[...(receipt === undefined ? [] : [wayFrom(page, `${pathOf('r')}#${receipt}`, 'Check a real payment')]), wayFrom(page, pathOf('live'), 'All real payments'), ...contract]}
        />
        {REPOSITORY !== null && <Group name="Read" items={documents()} />}
        <Group
          name="Runs on"
          items={[{ href: NOIR_INSTALL_PAGE, text: 'Noir Wallet', away: true }, { href: ZCASH_PAGE, text: 'Zcash', away: true }, { href: BNB_CHAIN_PAGE, text: 'BNB Chain', away: true }, STATUS]}
        />
      </nav>
      {page !== 'index' && <Crossed className="foot-strokes" />}
      <div className="foot-end">
        <p>No account, no cookies, no statistics.</p>
        {/* Not in a list above: the strokes are as high as five rows. */}
        <Links items={[shopsFrom(page), wayFrom(page, pathOf('terms'), 'Terms of use')]} />
      </div>
    </div>
  );
}
