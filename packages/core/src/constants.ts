// SPEC section 3. Every constant of the spec's table lives here and nowhere else, the factory deployment salt included.
import { getAddress, keccak256, toBytes, zeroAddress, type Address, type Hex } from 'viem';

export const BNB_CHAIN_ID = 56;

/** USDT on BNB Chain, 18 decimals. */
export const USDT_BNB: Address = getAddress('0x55d398326f99059fF775485246999027B3197955');
export const USDT_DECIMALS = 18;
/** `token == address(0)` means native BNB in the terms. */
export const NATIVE_TOKEN: Address = zeroAddress;
export const NATIVE_DECIMALS = 18;

export const ASSET_ID_USDT_BNB = 'nep141:bnb-0x55d398326f99059ff775485246999027b3197955.omdep.near';
export const ASSET_ID_BNB = 'nep141:bnb.omdep.near';
export const ASSET_ID_ZEC = 'nep141:zec.omft.near';
export const ZEC_DECIMALS = 8;

export const ROUTE_BASE_URL = 'https://1click.chaindefuser.com';

export const SANCTIONS_ORACLE: Address = getAddress('0x40C57923924B5c5c5455c48D93317139ADDaC8fb');
/** Marked as pure, like the salt below: whoever does not use them, as the web pages, does not load them. */
export const CREATE2_DEPLOYER: Address = /* @__PURE__ */ getAddress('0x4e59b44847b379578588920cA78FbF26c0B4956C');
/** The text whose keccak256 is the factory deployment salt (SPEC section 3). */
export const FACTORY_DEPLOY_SALT_TEXT = 'invoice-factory.v1';
/** keccak256("invoice-factory.v1"): the salt given to the deterministic deployer. A test compares it with contracts/deployments/predicted.json. */
export const FACTORY_DEPLOY_SALT: Hex = /* @__PURE__ */ keccak256(/* @__PURE__ */ toBytes(FACTORY_DEPLOY_SALT_TEXT));
/** Multicall3: a batch of settles is an aggregate3 call with allowFailure set (SPEC section 5, rule 8). */
export const MULTICALL3: Address = getAddress('0xcA11bde05977b3631167028862bE2a173976CA11');
/** Default public RPC. It serves eth_call and eth_getBlockReceipts and refuses eth_getLogs. */
export const BNB_RPC_URL = 'https://bsc-dataseed.bnbchain.org';
export const BNB_RPC_ALTERNATES: readonly string[] = [
  'https://bsc-dataseed1.defibit.io',
  'https://bsc-dataseed1.ninicoin.io',
  'https://bsc-rpc.publicnode.com',
];

export const BLOCKCHAIR_ZCASH_TX_URL = 'https://api.blockchair.com/zcash/dashboards/transaction/';
export const BLOCKCHAIR_ZCASH_ADDRESS_URL = 'https://api.blockchair.com/zcash/dashboards/address/';
/** ZecBlock (formerly CipherScan) public API: the second browser source chosen by spike 05. */
export const ZECBLOCK_API_URL = 'https://api.zecblock.com/v1';
/** A lightwalletd gRPC-web proxy hosted by ChainSafe. Spike 05: it probably forwards to zec.rocks. */
export const CHAINSAFE_LIGHTWALLETD_URL = 'https://zcash-mainnet.chainsafe.dev';
export const LIGHTWALLETD_DEFAULT_HOST = 'zec.rocks:443';
/** Operator label shared by every source that reads from the zec.rocks lightwalletd servers. */
export const ZEC_ROCKS_OPERATOR = 'zec.rocks';

export const NOIR_ADAPTER_PACKAGE = '@rhea-finance/zcash-wallet-adapter';
export const NOIR_ADAPTER_VERSION = '0.2.13';

/** The app's token allow list (SPEC section 4): USDT only. This is the default of every function that takes a list. */
export const ALLOWED_TOKENS: readonly Address[] = [USDT_BNB];
/** USDT and native BNB. Pass it explicitly; native BNB stays off the default list until the route is tested with it. */
export const TOKENS_WITH_NATIVE: readonly Address[] = [USDT_BNB, NATIVE_TOKEN];

/** A link carries an expiry of 1 .. 8640000000000 seconds (the range a JavaScript Date can show). */
export const MAX_LINK_EXPIRY = 8_640_000_000_000n;

/** 21 million ZEC in zatoshi. No output and no quote can be larger. */
export const MAX_ZATOSHI = 2_100_000_000_000_000n;
/**
 * "Smallest route amount" of the SPEC table: 0.00132 ZEC. The route enforces it itself. NO RULE OF THIS LIBRARY USES IT:
 * a quote below it is not refused here (the SPEC states no such rule). It is exported for a page that wants to tell the
 * payer why the route gave no quote for a very small invoice.
 */
export const MIN_ROUTE_ZATOSHI = 132_000n;

/** A real quote may cost at most this percentage of the indicative quote shown to the payer. */
export const QUOTE_MAX_PERCENT_OF_INDICATIVE = 110n;

/** The settlement history reader follows at most this many blocks (SPEC section 5, rule 9). */
export const MAX_HISTORY_HOPS = 25;

/** The Zcash block may be at most this many seconds later than the BNB Chain block of the transfer (SPEC section 7). */
export const ZCASH_AFTER_BNB_MAX_SECONDS = 2 * 60 * 60;
/** The most different destination transactions of one route record that are read (SPEC section 7, row bnb-transfer). */
export const MAX_DESTINATION_TRANSACTIONS = 16;

/** The current time handed to the quote functions is in milliseconds: a value below this is refused (SPEC section 6). */
export const MIN_NOW_MS = 1_000_000_000_000;

/** Slippage tolerance of every quote request, in basis points (SPEC section 6). */
export const QUOTE_SLIPPAGE_BPS = 100;

/** Maximum reference length in UTF-8 bytes. */
export const MAX_REFERENCE_BYTES = 140;

/** Quote deadline cap: the earlier of the invoice expiry and now plus this many seconds. */
export const QUOTE_MAX_DEADLINE_SECONDS = 2 * 60 * 60;

/** Zcash transaction version groups (SPEC section 7). */
export const VERSION_GROUP_V4 = 0x892f2085;
export const VERSION_GROUP_V5 = 0x26a7270a;
export const VERSION_GROUP_V6 = 0xd884b698;

/** Mainnet transparent address version prefixes. */
export const T_ADDR_P2PKH_PREFIX = [0x1c, 0xb8] as const;
export const T_ADDR_P2SH_PREFIX = [0x1c, 0xbd] as const;

/** The seven route states. */
export const ROUTE_STATES = [
  'PENDING_DEPOSIT',
  'KNOWN_DEPOSIT_TX',
  'INCOMPLETE_DEPOSIT',
  'PROCESSING',
  'SUCCESS',
  'REFUNDED',
  'FAILED',
] as const;

/** Route asset id of a terms token, or undefined when the route has none. It does not apply the allow list. */
export function routeAssetIdOf(token: Address): string | undefined {
  if (token.toLowerCase() === USDT_BNB.toLowerCase()) return ASSET_ID_USDT_BNB;
  if (token === NATIVE_TOKEN) return ASSET_ID_BNB;
  return undefined;
}
