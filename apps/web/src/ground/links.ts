// Every address the app leads to. Inside, a page is linked by pathOf(name). Outside, a person opens the address and no
// page asks it: whom a page may ask stands in src/services.ts.
import { NOIR_INSTALL_PAGE, ROUTE_STATUS_PAGE } from '@payeeonly/session';
import { pathOf, type PageName } from '../pages.ts';

export { NOIR_INSTALL_PAGE, ROUTE_STATUS_PAGE };

const BSCSCAN = 'https://bscscan.com';
const ZECBLOCK = 'https://zecblock.com';
const SOURCIFY = 'https://repo.sourcify.dev';
/** The second source of a receipt names its own page there. */
const BLOCKCHAIR = 'https://blockchair.com';
/** BNB Chain in BscScan, Zcash in ZecBlock: the pages that the checks of a receipt name as their first sources. */
export const bnbTx = (hash: string): string => `${BSCSCAN}/tx/${hash}`;
export const bnbAddress = (address: string): string => `${BSCSCAN}/address/${address}`;
/** The source of a contract, compiled again by Sourcify and compared with the code on BNB Chain. */
export const bnbSource = (address: string): string => `${SOURCIFY}/56/${address}`;
export const zcashTx = (txid: string): string => `${ZECBLOCK}/tx/${txid}`;

/** The countries and regions the route excludes, kept by its operator (docs/TERMS.md section 2). */
export const JURISDICTIONS_PAGE = 'https://docs.near-intents.org/security-compliance/restricted-jurisdictions';

/** The source code. Null would take every link to it off the pages. */
export const REPOSITORY: string | null = 'https://github.com/duongnq2798/payee-only';

/** A document of the repository, by its name there. */
export const docOf = (name: 'USER_GUIDE' | 'API' | 'JUDGES' | 'CHECKOUT'): string => `${REPOSITORY}/blob/main/docs/${name}.md`;

/** What was checked about every payment, kept in the repository; of the run on the testnet, every transaction. */
export const EVIDENCE_PAGE = `${REPOSITORY}/tree/main/evidence`;
export const TESTNET_PAGE = `${REPOSITORY}/blob/main/evidence/testnet/README.md`;

/** The two chains, for who meets one of them here first. */
export const ZCASH_PAGE = 'https://z.cash';
export const BNB_CHAIN_PAGE = 'https://www.bnbchain.org';

/** The film of the app on YouTube, for who cannot play the one that lies on this site. */
export const FILM_ELSEWHERE = 'https://youtu.be/CtShNQ03FH4';

/** Every origin above. An address of the app that is neither here nor in src/services.ts breaks a rule of scripts/check-dist.ts. */
export const linkedOrigins = (): string[] => [BSCSCAN, SOURCIFY, ZECBLOCK, BLOCKCHAIR, ROUTE_STATUS_PAGE, NOIR_INSTALL_PAGE, JURISDICTIONS_PAGE, REPOSITORY, ZCASH_PAGE, BNB_CHAIN_PAGE, FILM_ELSEWHERE].flatMap((url) => (url === null ? [] : [new URL(url).origin]));

export interface NavigationItem {
  href: string;
  text: string;
  /** This is the page the person is on. */
  current: boolean;
}

/** The links at the head of a page. A simulated page leads to simulated pages; the way out stands in its band. */
export function navigationOf(page: PageName): NavigationItem[] {
  const simulated = page.startsWith('demo/');
  const at = (name: 'new' | 'requests' | 'r', text: string): NavigationItem => {
    const target: PageName = simulated ? `demo/${name}` : name;
    return { href: pathOf(target), text, current: target === page };
  };
  // The simulation asks nobody, so it has nothing that is live.
  const live: NavigationItem[] = simulated ? [] : [{ href: pathOf('live'), text: 'Proof', current: page === 'live' }];
  return [at('new', 'Request a payment'), at('requests', 'Your requests'), at('r', 'Check a receipt'), ...live];
}
