// Every number and every name of a fact on the landing page, with the place it was read from. A test holds them against
// those files, so a number that changes there has to change here.

/** README.md, "What is proven today": the contracts, and those of their tests that run on a fork of BNB Chain mainnet. */
export const CONTRACT_TESTS = 140;
export const FORK_TESTS = 8;
/** README.md, the same row: single changes to the code of the contracts, one at a time (contracts/README.md lists them). */
export const CODE_CHANGES = 116;
/** README.md, "Library". */
export const LIBRARY_TESTS = 1554;
/** README.md, "App without its screens". */
export const APP_TESTS = 1724;
export const DEFECTS = 99;
/** README.md, "How fast the route takes shielded ZEC" (spikes/06-shielded-deposit-survey): payments of other people. */
export const SURVEY = { credited: 472, of: 473, hours: 24, method: 'spikes/06-shielded-deposit-survey' } as const;
/** README.md, "The rules, tried on a public testnet". */
export const TESTNET_TRANSACTIONS = 1122;
/** README.md, "Contracts can wait for a payment". */
export const SALE_TESTS = 38;
export const SHOP_TESTS = 28;
/** The day on which all of these numbers were counted again. */
export const COUNTED = '1 January 2027';

/** docs/TERMS.md section 5: what the route charges more because this site uses it without a key, and the margin of a price. */
export const ROUTE_WITHOUT_KEY_PERCENT = 0.25;
export const MARGIN_PERCENT = 1;
/** `LIMITS.priceMovePercent` of the session is 102: the amount on the screen and two percent more. */
export const ASKED_AGAIN_PERCENT = 2;
/** docs/TERMS.md section 5; `QUOTE_MAX_PERCENT_OF_INDICATIVE` of the library. */
export const REFUSED_PERCENT = 10;
/** docs/TERMS.md section 4. Measured on the payments below, from the Zcash block to the USDT; and how long a payer should allow. */
export const MINUTES = { from: 'one', to: 'three', allow: 15 } as const;

/** examples/README.md, "A contract", character for character. */
export const SOLIDITY = `function isPaid(uint64 expiry, bytes32 refHash) public view returns (bool) {
    bytes32 id = factory.invoiceId(Terms(token, seller, PRICE, expiry, refHash));
    (uint256 totalPaid,,,) = factory.invoices(id);
    return totalPaid >= PRICE;
}`;

export interface MainnetPayment {
  /** The file with the checks of this payment, in evidence/. */
  checkedIn: string;
  /** "5.00 USDT, 28 Dec 2026" */
  what: string;
  zcashTxid: string;
  /** The transaction that brought the USDT to the address of the request. */
  deliveredIn: string;
  /** The transaction that moved the USDT to the payee. */
  settledIn: string;
  /** From the time of the Zcash block to that of the block in which the whole amount was at the address of the request. */
  seconds: number;
  /** What stands after the # of its receipt link, as in the file. */
  receipt: string;
}
/** evidence/sale: the sale in which the contract of examples/locked-sale gave an NFT to its buyer on BNB Chain mainnet. */
export const HANDED_OVER = '0x9812a76ddc354376402e101ca893d6223ffdfa4ca3fdee4b554690842d872a67';
/** By itself, because the example leads to it and the browser then needs no other payment. */
export const NEWEST_RECEIPT = 'v1.eyJjIjo1NiwidCI6IjB4NTVkMzk4MzI2Zjk5MDU5ZkY3NzU0ODUyNDY5OTkwMjdCMzE5Nzk1NSIsInAiOiIweDMzNkMyMTZFQzFlMWFmOGZGYTRhOWJlZTVGMjc2OGM0YjhiODllNGMiLCJhIjoiMTUwMDAwMDAwMDAwMDAwMDAwMCIsImUiOjE3OTg4OTQ4MDAsInIiOiJXYWxsZXQgY29ubmVjdGlvbiB0ZXN0IiwicyI6IjB4ZDBkYzMwMmQ0YzQwYmNkNTQzNGU0YWNiZjU4MDljMjU0N2YwMzg3MWI2MjU0OGVmYzc3YTdkYjVjMWE5NTQxNyJ9.t1cAat3gcsVM7pEmh4v3eqCGJ8x5yCyno29.31e3d074dd6d9ec6513cc9759b336784b1d4c5f2ed9a7dc4daeb7d070f2e1c90';
/** Real payments, newest first. All of them are between wallets of our own, and the page says so. */
export const PAYMENTS: readonly MainnetPayment[] = [
  {
    checkedIn: 'app/verify-31e3d074dd6d9ec6513cc9759b336784b1d4c5f2ed9a7dc4daeb7d070f2e1c90.json',
    what: '1.50 USDT on this site, 26 Dec 2026',
    zcashTxid: '31e3d074dd6d9ec6513cc9759b336784b1d4c5f2ed9a7dc4daeb7d070f2e1c90',
    deliveredIn: '0x7066a0aea8cde6404014e368999b4dd88acaaf86ff79698b409afa4ff2e1861f',
    settledIn: '0xf3b0b60013ca5152a4f97709217f01a728a7c73271361bdea87696b2726e7f46',
    seconds: 125,
    receipt: NEWEST_RECEIPT,
  },
  {
    checkedIn: 'sale/sale-45e94070600418700ae6f19bdbdf0ed53ea2ad1c668c966ade4e8d9d289583ed.json',
    what: '1.50 USDT for an NFT, 26 Dec 2026',
    zcashTxid: '45e94070600418700ae6f19bdbdf0ed53ea2ad1c668c966ade4e8d9d289583ed',
    deliveredIn: '0x4f1e7e734435771d55f6189b457ca81576586bdb0a18392ef89b65072538de5e',
    settledIn: HANDED_OVER,
    seconds: 173,
    receipt: 'v1.eyJjIjo1NiwidCI6IjB4NTVkMzk4MzI2Zjk5MDU5ZkY3NzU0ODUyNDY5OTkwMjdCMzE5Nzk1NSIsInAiOiIweDMzNkMyMTZFQzFlMWFmOGZGYTRhOWJlZTVGMjc2OGM0YjhiODllNGMiLCJhIjoiMTUwMDAwMDAwMDAwMDAwMDAwMCIsImUiOjE3OTg0MTYwMDAsInIiOiJMb2NrZWQgc2FsZSBvZiBpdGVtIDEgb2YgMHhkQjY3MjQ1MjRCMTRBMkU0NDk4RTQ2NkYzNmE4NTlmRjdmM0U4MTlEIiwicyI6IjB4MjA4MjlhZjc4YWY0NjFkMWE3OGVkYzQ5NTM0NDg2MGY0ZGM5YjczNDliY2ZhNjQ0ZTcyZTg3NDRmMjc2ZWJjNyJ9.t1UbhAk3JBBr8bi93GAbJu5UM6x477TbdPu.45e94070600418700ae6f19bdbdf0ed53ea2ad1c668c966ade4e8d9d289583ed',
  },
  {
    checkedIn: 'g1/verify-f1fb86d47f3d7315eba59b09a46107696ad57d425df182d35243df6deaa89133.json',
    what: '1.50 USDT, 26 Dec 2026',
    zcashTxid: 'f1fb86d47f3d7315eba59b09a46107696ad57d425df182d35243df6deaa89133',
    deliveredIn: '0x7edf7c5532653e59d40b5563d6e57bda55cf44ed1d69efcb5cdeafdba63baad2',
    settledIn: '0x69c4dea929e69a3f5749de3b424937031cc0c9cbb990ff6df755f4d0cb9aea07',
    seconds: 80,
    receipt: 'v1.eyJjIjo1NiwidCI6IjB4NTVkMzk4MzI2Zjk5MDU5ZkY3NzU0ODUyNDY5OTkwMjdCMzE5Nzk1NSIsInAiOiIweDMzNkMyMTZFQzFlMWFmOGZGYTRhOWJlZTVGMjc2OGM0YjhiODllNGMiLCJhIjoiMTUwMDAwMDAwMDAwMDAwMDAwMCIsImUiOjE3OTgyNTMzODMsInIiOiJHMSBydW4gMiIsInMiOiIweGJiZmE3OWJhYTg4MjBiYWNhYzEwNzRlYjU3NzY5ZTA1ZTY2ODAzNzZkYWJiMGRiYThjYmQwYTFkMzI3YWFhNmEifQ.t1JrGGKstqoXSyeG1kAtZsBnX9VHzPUbsme.f1fb86d47f3d7315eba59b09a46107696ad57d425df182d35243df6deaa89133',
  },
  {
    checkedIn: 'g1/verify-1c3a19d85e732362ff1912e3983bdeea2cf64de75d8cd0257e4d3dcfb608f86b.json',
    what: '1.50 USDT, 25 Dec 2026',
    zcashTxid: '1c3a19d85e732362ff1912e3983bdeea2cf64de75d8cd0257e4d3dcfb608f86b',
    deliveredIn: '0xb3ba287b241ed8c932e78b977a3d05f5822dceef5621d27bb2a8ea31ff8698a3',
    settledIn: '0x5b52d1e2cd44dc6ec7a6076921eca4b94859dba88b5823c03672d820bb31a5dd',
    seconds: 76,
    receipt: 'v1.eyJjIjo1NiwidCI6IjB4NTVkMzk4MzI2Zjk5MDU5ZkY3NzU0ODUyNDY5OTkwMjdCMzE5Nzk1NSIsInAiOiIweDMzNkMyMTZFQzFlMWFmOGZGYTRhOWJlZTVGMjc2OGM0YjhiODllNGMiLCJhIjoiMTUwMDAwMDAwMDAwMDAwMDAwMCIsImUiOjE3OTgyMjM3NzIsInIiOiJHMSBydW4gMSIsInMiOiIweDE3ZWFiM2YxYjNjMzMyN2FiYTY4MWUzZDE4ZGQyMDRjMDJjZGY5NDFlMDA5MTQ2ZWE1NTUzMmRjNTJkNTkxY2QifQ.t1fzZ8uX4cKsBBAvN52TpcedRC6qMT6mkP3.1c3a19d85e732362ff1912e3983bdeea2cf64de75d8cd0257e4d3dcfb608f86b',
  },
];
