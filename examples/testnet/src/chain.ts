// Sending and reading on chain 97. Every transaction is tried with eth_call first, so that a refusal has a name, and is then really
// sent, a refused one as well: the refusal is on the chain for anybody to see.
import { readFileSync } from 'node:fs';
import {
  BaseError, ContractFunctionRevertedError, createPublicClient, decodeErrorResult, encodeDeployData, encodeFunctionData, http, parseAbi, parseGwei,
  type Abi, type Address, type Hex, type PublicClient, type TransactionReceipt,
} from 'viem';
import type { PrivateKeyAccount } from 'viem/accounts';
import { bscTestnet } from 'viem/chains';

export const CHAIN_ID = 97;
export const RPCS = ['https://bsc-testnet-rpc.publicnode.com', 'https://data-seed-prebsc-1-s1.bnbchain.org:8545', 'https://bsc-testnet.drpc.org'];
/** The deployment on mainnet. Testnet has to give the same address and the same code. */
export const { factory: FACTORY, vaultImplementation: VAULT } = JSON.parse(
  readFileSync(new URL('../../../contracts/deployments/56.json', import.meta.url), 'utf8'),
) as { factory: Address; vaultImplementation: Address };

export const FACTORY_ABI = parseAbi([
  'struct Terms { address token; address payee; uint256 amount; uint64 expiry; bytes32 refHash; }',
  'function settle(Terms t) returns (uint256)',
  'function recover(Terms t, address asset) returns (uint256)',
  'function vaultOf(Terms t) view returns (address)',
  'function vaultImplementation() view returns (address)',
  'function invoices(bytes32 id) view returns (uint256 totalPaid, uint64 firstSettledBlock, uint64 lastSettledBlock, uint64 settlements)',
  'event InvoiceSettled(bytes32 indexed invoiceId, address indexed payee, address indexed token, uint256 amountDue, uint256 amountSwept, uint256 totalPaid, uint8 status, uint64 expiry, bytes32 refHash, address vault, uint64 previousSettledBlock)',
  'event AssetRecovered(bytes32 indexed invoiceId, address indexed payee, address indexed asset, uint256 amount, address vault)',
]);
export const TOKEN_ABI = parseAbi([
  'function mint(address to, uint256 amount)', 'function transfer(address to, uint256 amount)', 'function balanceOf(address) view returns (uint256)',
  'event Transfer(address indexed from, address indexed to, uint256 value)',
]);
/** Every refusal that the cases expect, by the name a reader finds in the sources. */
const ERRORS = parseAbi([
  'error InvalidTerms()', 'error NothingToSettle()', 'error NotRecoverable()', 'error OnlyFactory()', 'error NativeTransferFailed()', 'error NotAnInvoiceAddress()',
  'error ReentrancyGuardReentrantCall()', 'error SafeERC20FailedOperation(address token)', 'error ERC20InsufficientBalance(address sender, uint256 balance, uint256 needed)',
  'error InvalidSale()', 'error IdUsed()', 'error ItemNotReceived()', 'error ItemNotMoved()', 'error NotOpen()', 'error NotPaidYet(uint256 arrived, uint256 price)', 'error TooEarly(uint256 until)', 'error AlreadyPaid()',
]);

export function errorName(data: Hex | undefined): string {
  if (data === undefined || data === '0x') return 'refused without a reason';
  try {
    return decodeErrorResult({ abi: ERRORS, data }).errorName;
  } catch {
    return `refused with ${(data.length - 2) / 2} bytes of no meaning`;
  }
}

function revertOf(e: unknown): Hex | undefined | null {
  if (!(e instanceof BaseError)) return null;
  const reverted = e.walk((x) => x instanceof ContractFunctionRevertedError || (x as { code?: number }).code === 3 || /revert|out of gas|invalid opcode/i.test((x as Error).message ?? ''));
  if (!reverted) return null;
  let data: Hex | undefined;
  e.walk((x) => {
    const d = (x as { data?: unknown }).data;
    if (typeof d === 'string' && d.startsWith('0x')) data = d as Hex;
    return false;
  });
  return data;
}

export interface Artifact { abi: Abi; bytecode: { object: Hex } }
export function artifact(name: string): Artifact {
  const where: Record<string, string> = { LockedSale: '../../locked-sale/out/LockedSale.sol', OneItem: '../../locked-sale/out/OneItem.sol', InvoiceFactory: '../../../contracts/out/InvoiceFactory.sol' };
  return JSON.parse(readFileSync(new URL(`${where[name] ?? '../../../contracts/out/Mocks.sol'}/${name}.json`, import.meta.url), 'utf8')) as Artifact;
}

export const pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/** Public nodes stand behind balancers and can be a block apart: ask again for a while before believing a wrong answer. */
export async function retry<T>(ask: () => Promise<T>, good: (v: T) => boolean = () => true, tries = 12): Promise<T> {
  for (let n = 1; ; n++) {
    try {
      const v = await ask();
      if (good(v) || n >= tries) return v;
    } catch (e) {
      if (n >= tries) throw e;
    }
    await pause(400);
  }
}

export interface Call { to?: Address; data?: Hex; value?: bigint; gas?: bigint }
export interface Sent { hash: Hex; receipt: TransactionReceipt; got: string }

export class Chain {
  readonly clients: PublicClient[];
  readonly #nonces = new Map<Address, number>();
  constructor(rpcs: string[]) {
    this.clients = rpcs.map((url) => createPublicClient({ chain: bscTestnet, transport: http(url, { retryCount: 4, timeout: 20_000 }) }) as PublicClient);
  }
  get main(): PublicClient { return this.clients[0] as PublicClient; }

  /** 'done', or the name of the refusal. */
  async try(from: Address, call: Call): Promise<string> {
    try {
      await this.main.call({ account: from, ...call, gas: call.gas ?? GAS });
      return 'done';
    } catch (e) {
      const data = revertOf(e);
      if (data === null) throw e;
      return errorName(data);
    }
  }

  async broadcast(from: PrivateKeyAccount, call: Call): Promise<Hex> {
    let nonce = this.#nonces.get(from.address);
    nonce ??= await this.main.getTransactionCount({ address: from.address, blockTag: 'pending' });
    const raw = await from.signTransaction({ chainId: CHAIN_ID, type: 'legacy', gasPrice: parseGwei('0.1'), nonce, gas: call.gas ?? GAS, ...call });
    const sent = await Promise.allSettled(this.clients.map((c) => c.sendRawTransaction({ serializedTransaction: raw })));
    const ok = sent.find((s) => s.status === 'fulfilled');
    if (!ok) throw (sent[0] as PromiseRejectedResult).reason;
    this.#nonces.set(from.address, nonce + 1);
    return ok.value;
  }

  /** Asks every node in turn. Not viem's waiter: it waits for the next block, and misses a transaction that is already in the last one. */
  async receipt(hash: Hex): Promise<TransactionReceipt> {
    for (let n = 0; n < 300; n++) {
      const r = await (this.clients[n % this.clients.length] as PublicClient).getTransactionReceipt({ hash }).catch(() => null);
      if (r) return r;
      await pause(300);
    }
    throw new Error(`no receipt for ${hash} after 90 seconds`);
  }

  /** Names the outcome with eth_call, sends, and reads the outcome from the receipt. The two have to agree. */
  async send(from: PrivateKeyAccount, call: Call, expected = 'done'): Promise<Sent> {
    const said = await retry(() => this.try(from.address, call), (v) => v === expected);
    const hash = await this.broadcast(from, call);
    const receipt = await this.receipt(hash);
    const done = receipt.status === 'success';
    return { hash, receipt, got: done === (said === 'done') ? said : `eth_call said "${said}", the chain says "${receipt.status}"` };
  }

  async deploy(from: PrivateKeyAccount, name: string, args: unknown[] = []): Promise<{ address: Address; hash: Hex }> {
    const { abi, bytecode } = artifact(name);
    const { receipt, hash, got } = await this.send(from, { data: encodeDeployData({ abi, bytecode: bytecode.object, args }), gas: 4_000_000n });
    if (got !== 'done' || !receipt.contractAddress) throw new Error(`${name} was not deployed: ${got}`);
    await retry(() => this.main.getCode({ address: receipt.contractAddress as Address }), (c) => c !== undefined);
    return { address: receipt.contractAddress, hash };
  }
}

export const GAS = 600_000n;
export const call = (abi: Abi, functionName: string, args: unknown[]): Hex => encodeFunctionData({ abi, functionName, args });
