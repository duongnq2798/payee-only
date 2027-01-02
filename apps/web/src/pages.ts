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
  simulated: boolean;
  /** Who the page may ask. Its content security policy holds it to that (scripts/policy.ts). */
  services: readonly ServiceName[];
  /** Search engines may list it. The other pages show nothing without a link or a browser that has been here. */
  indexed: boolean;
  /** Shows a session: without its script it is an empty form, and what it says changes while a person reads it. */
  live: boolean;
  /** What everybody can read stands on the clear ground, in every state of the page. What somebody does for himself is dark. */
  ground: Ground;
}
export type Ground = 'dark' | 'clear';

/** Runs over the labelled simulation. The pages ask this by the name: the list below, with its titles and descriptions, is for the build
 *  and weighs nothing in the browser. */
export const isSimulated = (name: PageName): boolean => name.startsWith('demo/');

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
  simulated: isSimulated(name),
  services,
  indexed,
  live: services.length > 0,
  ground: groundOf(name),
});
/** The records: a receipt, and what both chains say. */
const groundOf = (name: PageName): Ground => (['r', 'demo/r', 'live'].includes(name) ? 'clear' : 'dark');
/** A simulated page asks nobody: its policy allows no connection at all. */
const demo = (name: PageName, title: string): PageInfo => ({
  name,
  path: pathOf(name),
  title: `Simulation: ${title} · ${NAME}`,
  description: 'A simulation of the app. No wallet, no money, no network.',
  simulated: isSimulated(name),
  services: [],
  indexed: false,
  live: true,
  ground: groundOf(name),
});

export const PAGES: readonly PageInfo[] = /* @__PURE__ */ (() => [
  real('index', 'request USDT, get paid from shielded ZEC', 'Send a link for an exact amount in USDT on BNB Chain. The payer approves one payment in Noir Wallet, from shielded ZEC. Anyone can check the receipt.', [], true),
  real('new', 'Request a payment', 'Make a payment request in USDT on BNB Chain that can be paid from shielded ZEC.', ['bnb']),
  real('requests', 'Your requests', 'The payment requests this browser has made, and what came in.', RECEIPT),
  real('pay', 'Pay a request', 'Pay a request in USDT on BNB Chain from shielded ZEC.', [...RECEIPT, 'near']),
  real('r', 'Receipt', 'Check a payment from public data, without a wallet.', RECEIPT),
  real('live', 'Proof, live from both chains', 'Our real payments on mainnet with every transaction, checked by your own browser while you look, the newest blocks, and the ZEC on the bridge.', [...RECEIPT, 'near'], true),
  real('shops', 'For shops', 'A payment button for shops: the buyer pays from shielded ZEC, the shop gets USDT on BNB Chain, and its own server reads that an order is paid.', [], true),
  real('terms', 'Terms of use', 'The terms of use, what is public, and which services learn what.', [], true),
  real('404', 'Page not found', 'There is no page at this address.', []),
  demo('demo/new', 'Request a payment'),
  demo('demo/requests', 'Your requests'),
  demo('demo/pay', 'Pay a request'),
  demo('demo/r', 'Receipt'),
  demo('demo/shop', 'An example shop'),
])();

export function pageOf(name: PageName): PageInfo {
  const page = PAGES.find((p) => p.name === name);
  if (!page) throw new Error(`no page ${name}`);
  return page;
}

/** The entry of a page under src/entries, without its ending. */
export const entryOf = (name: string): string => name.replaceAll('/', '-');
