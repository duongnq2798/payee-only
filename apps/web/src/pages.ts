// Every document of the app. This file imports nothing: the build scripts, the test server, the tests and the pages
// themselves read it.

export type ServiceName = 'bnb' | 'nodes' | 'route' | 'zecblock' | 'blockchair' | 'chainsafe' | 'near';

export type PageName = 'index' | 'new' | 'requests' | 'pay' | 'r' | 'live' | 'shops' | 'terms' | '404' | 'demo/new' | 'demo/requests' | 'demo/pay' | 'demo/r' | 'demo/shop';

export interface PageInfo {
  /** Also the file on the host: `<name>.html`. */
  name: PageName;
  /** The address, without `.html`. */
  path: string;
  title: string;
  description: string;
  /** Runs over the labelled simulation. */
  simulated: boolean;
  /** Who the page may ask. Its content security policy holds it to that (scripts/policy.ts). */
  services: readonly ServiceName[];
  /** Search engines may list it. The other pages show nothing without a link or a browser that has been here. */
  indexed: boolean;
  /** Shows a session: without its script it is an empty form, and what it says changes while a person reads it. */
  live: boolean;
}

/** The address of a page. */
export const pathOf = (name: PageName): string => (name === 'index' ? '/' : `/${name}`);

const NAME = 'Payee Only';
/** Whom a check of a receipt asks. */
const RECEIPT: readonly ServiceName[] = ['bnb', 'nodes', 'route', 'zecblock', 'blockchair', 'chainsafe'];
const real = (name: PageName, title: string, description: string, services: readonly ServiceName[], indexed = false): PageInfo => ({
  name,
  path: pathOf(name),
  title: name === 'index' ? `${NAME}: ${title}` : `${title} · ${NAME}`,
  description,
  simulated: false,
  services,
  indexed,
  live: services.length > 0,
});
/** A simulated page asks nobody: its policy allows no connection at all. */
const demo = (name: PageName, title: string): PageInfo => ({
  name,
  path: pathOf(name),
  title: `Simulation: ${title} · ${NAME}`,
  description: 'A simulation of the app. No wallet, no money, no network.',
  simulated: true,
  services: [],
  indexed: false,
  live: true,
});

export const PAGES: readonly PageInfo[] = [
  real('index', 'request USDT, get paid from shielded ZEC', 'Send a link for an exact amount in USDT on BNB Chain. The payer approves one payment in Noir Wallet, from shielded ZEC. Anyone can check the receipt.', [], true),
  real('new', 'New request', 'Make a payment request in USDT on BNB Chain that can be paid from shielded ZEC.', ['bnb']),
  real('requests', 'Your requests', 'The payment requests this browser has made, and what came in.', RECEIPT),
  real('pay', 'Pay a request', 'Pay a request in USDT on BNB Chain from shielded ZEC.', [...RECEIPT, 'near']),
  real('r', 'Receipt', 'Check a payment from public data, without a wallet.', RECEIPT),
  real('live', 'Live from both chains', 'The newest blocks, the ZEC on the bridge, and our real payments, checked by your own browser while you look.', [...RECEIPT, 'near'], true),
  real('shops', 'For shops', 'A payment button for shops: the buyer pays from shielded ZEC, the shop gets USDT on BNB Chain, and its own server reads that an order is paid.', [], true),
  real('terms', 'Terms of use', 'The terms of use, what is public, and which services learn what.', [], true),
  real('404', 'Page not found', 'There is no page at this address.', []),
  demo('demo/new', 'New request'),
  demo('demo/requests', 'Your requests'),
  demo('demo/pay', 'Pay a request'),
  demo('demo/r', 'Receipt'),
  demo('demo/shop', 'An example shop'),
];

export function pageOf(name: PageName): PageInfo {
  const page = PAGES.find((p) => p.name === name);
  if (!page) throw new Error(`no page ${name}`);
  return page;
}

/** The entry of a page under src/entries, without its ending. */
export const entryOf = (name: string): string => name.replaceAll('/', '-');
