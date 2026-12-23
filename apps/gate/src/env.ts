// Everything the page touches outside itself, behind one interface, so that mock mode can replace it wholesale.
import { NoirZcashWalletAdapter } from '@rhea-finance/zcash-wallet-adapter/noir-wallet';
import {
  RouteClient,
  assessRefundAddress,
  browserZcashSources,
  remoteText,
  type BnbReader,
  type QuoteRequest,
  type QuoteResponse,
  type RefundAddressAssessment,
  type StatusResponse,
  type ZcashSource,
} from '@zecpay/core';
import { createPublicClient, createWalletClient, custom, type Address, type Hex, type PublicClient } from 'viem';
import { bsc } from 'viem/chains';
import { PageError, ensureChain, evmHashFromAnswer } from './guards';
import { RPC_URLS, readTransport } from './rpc';
import type { Eip1193 } from './wallets';

export interface WalletLike {
  readonly chainId: string;
  readonly transparentAddress: string | null;
  readonly shieldedAddress: string | null;
  readonly extensionVersion: string | null;
  detect(): Promise<boolean>;
  connect(): Promise<unknown>;
  getBalance(): Promise<{ transparent: string; shielded: string; total?: string; spendable?: string; available?: string }>;
  getMaxTransfer(r: { to: string; fundingSource: 'shielded' }): Promise<{ maxAmount: string; fee: string }>;
  signAndSendTransaction(r: { to: string; amount: string; fundingSource: 'shielded' }): Promise<string>;
  /** The addresses as the wallet states them now (getAccounts does not use the adapter's cache). */
  getAccounts?(): Promise<{ transparent?: string } | null>;
  on?(event: 'chainChanged' | 'accountChanged' | 'disconnect', cb: () => void): void;
}

export type ChainLike = BnbReader & Pick<PublicClient, 'waitForTransactionReceipt' | 'getBlockNumber'>;

export interface RouteLike {
  quote(req: QuoteRequest): Promise<QuoteResponse>;
  status(depositAddress: string): Promise<StatusResponse>;
  submitDeposit(a: { txHash: string; depositAddress: string }): Promise<StatusResponse>;
}

export interface EvmTx {
  account: Address;
  to: Address;
  data: Hex;
}

export interface EvmLike {
  /** True when no real wallet is called. */
  readonly simulated: boolean;
  /** Connects the chosen wallet and puts it on chain 56. Sends nothing. Returns the account. */
  prepare(provider: Eip1193 | null): Promise<Address>;
  /**
   * Opens the wallet prompt for exactly this transaction, with value 0, after checking chain id and account again.
   * Returns a transaction hash and nothing else: any other answer of the wallet throws. `asked` is called at the moment
   * the transaction is handed to the wallet: an error before it means that nothing was sent (R6).
   */
  send(tx: EvmTx, provider: Eip1193 | null, asked: () => void): Promise<Hex>;
}

export interface GateEnv {
  mock: boolean;
  wallet: WalletLike;
  route: RouteLike;
  chain: ChainLike;
  evm: EvmLike;
  /** Zcash sources for the in-page verify, asked in this order. */
  zcash: ZcashSource[];
  linkability(address: string): Promise<RefundAddressAssessment>;
  /** BNB Chain read endpoints, in the order they are asked. */
  rpcUrls: readonly string[];
  /** The clock of the page. Mock mode can move it forward. */
  now(): number;
  pollMs: number;
}

function realEvm(): EvmLike {
  const client = (provider: Eip1193 | null) => {
    if (!provider) throw new PageError('no EVM wallet chosen');
    return createWalletClient({ chain: bsc, transport: custom(provider) });
  };
  const assertChain = async (provider: Eip1193 | null) => {
    const id = await client(provider).getChainId();
    if (id !== 56) throw new PageError(`the wallet is on chain id ${remoteText(id)}, not 56 (BNB Chain); nothing was sent`);
  };
  return {
    simulated: false,
    async prepare(provider) {
      const c = client(provider);
      const [account] = await c.requestAddresses();
      if (!account) throw new PageError('wallet returned no account');
      await ensureChain({ switchChain: () => c.switchChain({ id: 56 }), addChain: () => c.addChain({ chain: bsc }) });
      await assertChain(provider);
      return account;
    },
    async send({ account, to, data }, provider, asked) {
      await assertChain(provider);
      const [now] = await client(provider).getAddresses();
      if (now !== account) throw new PageError('the connected account changed since the preview; prepare the transaction again');
      // viem asks for the chain id once more by itself, so the hand-over is seen at the provider. After some errors of
      // eth_sendTransaction viem asks again with wallet_sendTransaction: a second window for one press, whose answer would
      // hide that the first request may have gone out. It is refused here with "method not found"; viem then throws the
      // first error.
      const watched: Eip1193 = {
        async request(a) {
          if (a.method === 'wallet_sendTransaction') throw Object.assign(new Error('not asked: one wallet window for one press'), { code: -32601 });
          if (a.method === 'eth_sendTransaction') asked();
          return (provider as Eip1193).request(a);
        },
      };
      return evmHashFromAnswer(await client(watched).sendTransaction({ account, chain: bsc, to, data, value: 0n }));
    },
  };
}

export function realEnv(): GateEnv {
  const client = createPublicClient({ chain: bsc, transport: readTransport() });
  return {
    mock: false,
    wallet: new NoirZcashWalletAdapter({ network: 'mainnet' }) as unknown as WalletLike,
    route: new RouteClient(),
    chain: client as unknown as ChainLike,
    evm: realEvm(),
    zcash: browserZcashSources(),
    linkability: (a) => assessRefundAddress(a),
    rpcUrls: RPC_URLS,
    now: () => Date.now(),
    pollMs: 15_000,
  };
}
