// What one run of LockedSale is, computed from the seller's address and read from BNB Chain. No browser here: the page,
// the evidence script and the tests share it. Nothing in this file sends anything.
import { SIMULATION_PREFIX } from '@payeeonly/session';
import { BNB_CHAIN_ID, CREATE2_DEPLOYER, USDT_BNB, chainIdProblem, implementationAddress, invoiceFactoryAbi, invoiceId, refHash, toContractTerms, type Terms } from '@zecpay/core';
import {
  BaseError, ContractFunctionRevertedError, concat, encodeAbiParameters, encodeFunctionData, erc721Abi, getAddress, getCreate2Address, isAddress, isAddressEqual, keccak256, numberToHex,
  parseAbi, parseUnits, zeroAddress, type Address, type Hex, type PublicClient,
} from 'viem';
import predicted from '../../../../contracts/deployments/predicted.json' with { type: 'json' };
import pinned from '../contracts.json' with { type: 'json' };

export const FACTORY = getAddress(predicted.factory);
export const DEPLOYMENT = { factory: FACTORY, vaultImplementation: getAddress(predicted.vaultImplementation) };
export const SALE = getAddress(pinned.sale.address);
/** The one item of the collection. */
export const TOKEN_ID = 1n;
/** Fixed: the terms of a sale can then be found again from the chain alone. */
export const PRICE = parseUnits('1.5', 18);
/** LockedSale.GRACE, in seconds. */
export const GRACE = 3 * 86_400;
const DAY = 86_400;
/** How far back the page looks for a sale, by its expiry. */
const LOOK_BACK_DAYS = 60;

export const saleAbi = parseAbi([
  'struct Terms { address token; address payee; uint256 amount; uint64 expiry; bytes32 refHash; }',
  'function factory() view returns (address)',
  'function token() view returns (address)',
  'function open(address item, uint256 tokenId, address recipient, uint256 price, uint64 expiry, bytes32 refHash) returns (bytes32 invoiceId)',
  'function handOver(bytes32 invoiceId)',
  'function takeBack(bytes32 invoiceId)',
  'function termsOf(bytes32 invoiceId) view returns (Terms)',
  'function sales(bytes32 invoiceId) view returns (address seller, uint64 expiry, bool open, address recipient, address item, uint256 tokenId, uint256 price, bytes32 refHash)',
  'event SaleOpened(bytes32 indexed invoiceId, address indexed seller, address indexed recipient, address item, uint256 tokenId, uint256 price, uint64 expiry, bytes32 refHash)',
  'event HandedOver(bytes32 indexed invoiceId, address indexed recipient)',
  'event TakenBack(bytes32 indexed invoiceId, address indexed seller)',
  'error InvalidSale()',
  'error IdUsed()',
  'error ItemNotReceived()',
  'error ItemNotMoved()',
  'error NotOpen()',
  'error NotPaidYet(uint256 arrived, uint256 price)',
  'error TooEarly(uint256 until)',
  'error AlreadyPaid()',
]);

// ---- Addresses and calls that follow from the seller ----

const saleInit = pinned.sale.initCode as Hex;
const saleSalt = pinned.sale.salt as Hex;
if (getCreate2Address({ from: CREATE2_DEPLOYER, salt: saleSalt, bytecode: saleInit }) !== SALE || getAddress(pinned.sale.factory) !== FACTORY) {
  throw new Error('run/contracts.json does not fit contracts/deployments/predicted.json');
}

const itemInit = (seller: Address): Hex => concat([pinned.item.creationCode as Hex, encodeAbiParameters([{ type: 'address' }], [seller])]);
/** `n`: which collection of this seller. A second sale after a finished one needs the next number. */
export const itemAddress = (seller: Address, n: number): Address =>
  getCreate2Address({ from: CREATE2_DEPLOYER, salt: numberToHex(n, { size: 32 }), bytecode: itemInit(seller) });

export interface Call {
  to: Address;
  data: Hex;
}
export const deploySale = (): Call => ({ to: CREATE2_DEPLOYER, data: concat([saleSalt, saleInit]) });
export const deployItem = (seller: Address, n: number): Call => ({ to: CREATE2_DEPLOYER, data: concat([numberToHex(n, { size: 32 }), itemInit(seller)]) });
export const approveItem = (item: Address): Call => ({ to: item, data: encodeFunctionData({ abi: erc721Abi, functionName: 'approve', args: [SALE, TOKEN_ID] }) });
export const openSale = (item: Address, recipient: Address, terms: Terms): Call => ({
  to: SALE,
  data: encodeFunctionData({ abi: saleAbi, functionName: 'open', args: [item, TOKEN_ID, recipient, terms.amount, terms.expiry, refHash(terms)] }),
});
export const handOver = (id: Hex): Call => ({ to: SALE, data: encodeFunctionData({ abi: saleAbi, functionName: 'handOver', args: [id] }) });
export const takeBack = (id: Hex): Call => ({ to: SALE, data: encodeFunctionData({ abi: saleAbi, functionName: 'takeBack', args: [id] }) });

// ---- The terms of the request ----

/** The first midnight (UTC) that is at least 24 hours away. A sale stands under one of few times, so it can be found again. */
export const nextExpiry = (now: number): number => (Math.floor(now / DAY) + 2) * DAY;

/**
 * The request that pays for the item. Its salt follows from the item, and is therefore no secret: the reference of this
 * run is public in the evidence anyway, and the page can make the pay link again after every loss of its own data. An
 * application with private references takes 32 random bytes.
 */
export function termsFor(a: { seller: Address; item: Address; expiry: number; simulated: boolean }): Terms {
  return {
    chainId: BNB_CHAIN_ID,
    token: USDT_BNB,
    payee: a.seller,
    amount: PRICE,
    expiry: BigInt(a.expiry),
    reference: `${a.simulated ? SIMULATION_PREFIX : ''}Locked sale of item 1 of ${a.item}`,
    salt: keccak256(encodeAbiParameters([{ type: 'string' }, { type: 'address' }, { type: 'uint256' }], ['locked-sale.run.v1', a.item, TOKEN_ID])),
  };
}

// ---- What the chain says ----

export interface SaleFacts {
  id: Hex;
  terms: Terms;
  open: boolean;
  recipient: Address;
  totalPaid: bigint;
  pending: bigint;
}
export interface Facts {
  seller: Address;
  item: Address;
  block: bigint;
  /** Time of that block, in seconds. Every deadline is held against it, not against the clock of the computer. */
  now: number;
  /** The highest block that BNB Chain calls final. */
  finalized: bigint;
  factoryThere: boolean;
  saleThere: boolean;
  itemThere: boolean;
  holder: Address | null;
  approved: boolean;
  /** The open sale of this item, else its latest one. */
  sale: SaleFacts | null;
}

const hasCode = (code: Hex | undefined): boolean => code !== undefined && code !== '0x';

/** Throws when anything cannot be read: nothing is concluded from a part. */
export async function readFacts(client: PublicClient, a: { seller: Address; n: number; simulated: boolean }): Promise<Facts> {
  const wrong = await chainIdProblem(client);
  if (wrong) throw new Error(wrong);
  const { seller } = a;
  const item = itemAddress(seller, a.n);
  const [latest, final, factoryCode, saleCode, itemCode] = await Promise.all([
    client.getBlock({ blockTag: 'latest' }),
    client.getBlock({ blockTag: 'finalized' }),
    client.getCode({ address: FACTORY }),
    client.getCode({ address: SALE }),
    client.getCode({ address: item }),
  ]);
  const now = Number(latest.timestamp);
  const facts: Facts = {
    seller, item, now, block: latest.number, finalized: final.number, factoryThere: hasCode(factoryCode), saleThere: hasCode(saleCode), itemThere: hasCode(itemCode), holder: null, approved: false, sale: null,
  };
  if (facts.factoryThere) {
    const implementation = await client.readContract({ address: FACTORY, abi: invoiceFactoryAbi, functionName: 'vaultImplementation' });
    if (implementation !== DEPLOYMENT.vaultImplementation || implementationAddress(FACTORY) !== implementation) throw new Error('the factory does not name the vault implementation of the deployment file');
  }
  if (facts.itemThere) {
    const [holder, approved] = await Promise.all([
      client.readContract({ address: item, abi: erc721Abi, functionName: 'ownerOf', args: [TOKEN_ID] }),
      client.readContract({ address: item, abi: erc721Abi, functionName: 'getApproved', args: [TOKEN_ID] }),
    ]);
    Object.assign(facts, { holder, approved: isAddressEqual(approved, SALE) });
  }
  if (facts.itemThere && facts.saleThere && facts.factoryThere) facts.sale = await findSale(client, facts, a.simulated);
  return facts;
}

async function findSale(client: PublicClient, f: Facts, simulated: boolean): Promise<SaleFacts | null> {
  const last = nextExpiry(f.now);
  const possible = Array.from({ length: LOOK_BACK_DAYS + 3 }, (_, i) => {
    const terms = termsFor({ seller: f.seller, item: f.item, expiry: last - i * DAY, simulated });
    return { terms, id: invoiceId(terms, FACTORY) };
  });
  const rows = await client.multicall({
    allowFailure: false,
    batchSize: 0,
    contracts: possible.map(({ id }) => ({ address: SALE, abi: saleAbi, functionName: 'sales', args: [id] }) as const),
  });
  const found = rows.flatMap((r, i) => (r[0] === zeroAddress ? [] : [{ ...(possible[i] as (typeof possible)[number]), open: r[2], recipient: r[3] }]));
  const one = found.find((s) => s.open) ?? found[0];
  if (!one) return null;
  const [, totalPaid, pending] = await client.readContract({ address: FACTORY, abi: invoiceFactoryAbi, functionName: 'statusOf', args: [toContractTerms(one.terms)] });
  return { ...one, totalPaid, pending };
}

// ---- Where the run stands ----

export type Stage =
  | 'no-factory'
  | 'deploy-sale'
  | 'deploy-item'
  | 'approve'
  | 'open'
  | 'pay'
  /** The full price is there. */
  | 'hand-over'
  /** The expiry has passed and the price is not there. The seller waits for GRACE. */
  | 'expired'
  | 'take-back'
  | 'done'
  /** Somebody else holds the item, and this page finds no sale of it. */
  | 'lost';

export const isCovered = (s: SaleFacts): boolean => s.totalPaid + s.pending >= s.terms.amount;

export function stageOf(f: Facts): Stage {
  if (!f.factoryThere) return 'no-factory';
  if (!f.saleThere) return 'deploy-sale';
  if (!f.itemThere || f.holder === null) return 'deploy-item';
  if (f.sale?.open) {
    if (isCovered(f.sale)) return 'hand-over';
    const expiry = Number(f.sale.terms.expiry);
    return f.now > expiry + GRACE ? 'take-back' : f.now >= expiry ? 'expired' : 'pay';
  }
  // The recipient is never the seller (recipientProblem), so an item that is back with the seller was taken back.
  if (isAddressEqual(f.holder, f.seller)) return f.approved ? 'open' : 'approve';
  return f.sale ? 'done' : 'lost';
}

/** The request of this run: the one of the sale, or the one that a sale opened now would have. */
export const plannedTerms = (f: Facts, simulated: boolean): Terms =>
  f.sale && !['approve', 'open'].includes(stageOf(f)) ? f.sale.terms : termsFor({ seller: f.seller, item: f.item, expiry: nextExpiry(f.now), simulated });

/** Null when this address can be the buyer of the run. `code`: what stands at the address on BNB Chain. */
export function recipientProblem(text: string, f: Pick<Facts, 'seller' | 'item'>, code: Hex | undefined): string | null {
  if (!isAddress(text, { strict: true }) || text !== getAddress(text)) return 'This is not an address with its checksum. Copy it from the wallet, capitals included.';
  if (text === f.seller) return 'This is the address of the seller. The item has to go to another address, or nobody sees that it was handed over.';
  if ([SALE, f.item, FACTORY, DEPLOYMENT.vaultImplementation, USDT_BNB, CREATE2_DEPLOYER, zeroAddress].some((a) => a === text)) return 'This is the address of a contract of this run. The item would be stuck there.';
  // An account with code of its own by EIP-7702 is still an account with a key.
  if (hasCode(code) && !(code as string).startsWith('0xef0100')) return 'There is a contract at this address. It may not be able to move the item. Use an account of a wallet.';
  return null;
}

const REVERTS: Record<string, string> = {
  InvalidSale: 'the sale contract refuses these terms',
  IdUsed: 'this request was used or paid before',
  ItemNotReceived: 'the seller does not hold the item',
  NotOpen: 'this sale is closed already, the item was handed over or taken back',
  NotPaidYet: 'the full price is not there yet',
  TooEarly: 'the seller has to wait until 3 days after the expiry',
  AlreadyPaid: 'the price is there, so the item belongs to the buyer',
};
/** The error of the sale contract behind a failed call, in words; null when it is another error. */
export function revertReason(e: unknown): string | null {
  const r = e instanceof BaseError ? e.walk((x) => x instanceof ContractFunctionRevertedError) : null;
  const name = r instanceof ContractFunctionRevertedError ? r.data?.errorName : undefined;
  return name === undefined ? null : (REVERTS[name] ?? `the contract refuses it (${name})`);
}
