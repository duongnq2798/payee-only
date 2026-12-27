// The two simulated wallets, as providers: the real adapter and the real EVM port stand in front of them. The simulated
// Noir Wallet answers with the texts and codes of version 2.3.0 (github.com/NoirWallet/noir-wallet, tag v2.3.0).
import { NoirZcashWalletAdapter, type NoirZcashProvider } from '@rhea-finance/zcash-wallet-adapter/noir-wallet';
import { BNB_CHAIN_ID, zcashMessageHash } from '@zecpay/core';
import { bytesToHex, hexToBytes, numberToHex, sha256, stringToBytes, type Address, type Hex } from 'viem';
import { evmWallets, type Eip1193 } from '../browser/evm.js';
import { noirWallet } from '../browser/wallet.js';
import type { EvmWallets, ZcashWallet } from '../ports.js';
import { NOIR_DECLINED, NOIR_NOT_SYNCED, NOIR_SHIELD_DECLINED, NOIR_SIGN_DECLINED, NOIR_TIMED_OUT, zatoshiFromString } from '../rules.js';
import { sendToChain } from './chain.js';
import { HOSTILE_TEXT, type WalletWindows } from './control.js';
import { phaseTimes } from './route.js';
import { PAYERS, bnbHash, patternedAccount, zcashTxid, type Sim } from './world.js';

const BALANCE = '25';
const MAXIMUM = '24.9';
/** Three blocks, from the moment the wallet has sent them, until shielded funds can be spent. */
const SHIELDED_AFTER_MS = 75_000;
/** The provider of Noir Wallet gives every error of a Zcash method this code. */
const NOIR_CODE = -32603;
const fail = (message: string, code = NOIR_CODE): Error => Object.assign(new Error(message), { code });

export interface SimulatedNoir {
  wallet: ZcashWallet;
  /** What the wallet tells a page by itself. */
  tell(event: 'accountsChanged' | 'chainChanged', payload: unknown): void;
  addresses(): { transparent: string; shielded: string };
}

export function simulatedNoir(sim: Sim, windows: WalletWindows, speed: number): SimulatedNoir {
  const handlers = new Map<string, Set<(...args: unknown[]) => void>>();
  const isOpen = (): boolean => sim.world().connected && !sim.has('wallet-locked');
  const account = (): (typeof PAYERS)[number] => PAYERS[(sim.world().account + (sim.has('wallet-other-account') ? 1 : 0)) % 2] as (typeof PAYERS)[number];
  const shieldedFrom = (): number => sim.world().shieldedFrom ?? Infinity;
  const isShielded = (): boolean => !sim.has('wallet-transparent-only') || sim.now() >= shieldedFrom();
  const addresses = (): { transparent: string; shielded: string } => {
    if (sim.has('wallet-wrong-network')) return { transparent: 'tmSimulatedTestnetAddress', shielded: 'utest1simulatedaddress' };
    const a = account();
    return { transparent: a.address, shielded: `u1simulatedshieldedaddress${PAYERS.indexOf(a)}` };
  };
  const assertOpen = (): void => {
    if (!isOpen()) throw fail('Not authorized. Call zcash_requestAccounts first.');
  };

  async function connect(): Promise<unknown> {
    const answered = await windows.answer();
    if (sim.has('wallet-locked')) throw fail('User cancelled the unlock request.');
    if (!answered || sim.has('wallet-connect-declined')) throw fail('simulated: the connection was declined');
    sim.change((w) => (w.connected = true));
    return addresses();
  }

  function maximum(): unknown {
    assertOpen();
    return { maxAmount: sim.has('maximum-unreadable') ? 'simulated: no number' : sim.has('maximum-too-low') || !isShielded() ? '0.00000001' : MAXIMUM, fee: '0.0002' };
  }

  async function send(a: { to: string; amount: string; fundingSource?: string }): Promise<unknown> {
    if (a.fundingSource !== 'shielded') throw fail('simulated: this wallet pays from shielded funds only');
    const answered = await windows.answer();
    if (sim.has('wallet-locked')) throw fail('User cancelled the unlock request.');
    if (!answered || sim.has('wallet-declined')) throw fail(NOIR_DECLINED);
    if (sim.has('wallet-not-synced')) throw fail(NOIR_NOT_SYNCED);
    if (sim.has('wallet-error')) throw fail(HOSTILE_TEXT);
    const zat = zatoshiFromString(a.amount);
    if (zat === null) throw fail('simulated: the amount cannot be read');
    if (sim.has('wallet-expires')) return sim.change((w) => zcashTxid(++w.seq));
    const txid = sim.change((w) => {
      const n = ++w.seq;
      const at = sim.now();
      w.payments.push({ txid: zcashTxid(n), to: a.to, zat: (sim.has('route-short') ? zat / 2n : zat).toString(), at, ...phaseTimes(at, speed), deliveryHash: bnbHash('delivery', n) });
      return zcashTxid(n);
    });
    if (sim.has('wallet-answer-lost')) throw fail(NOIR_TIMED_OUT, 4900);
    return sim.has('wallet-no-txid') ? 'simulated: sent, but this is no transaction id' : txid;
  }

  function balance(): unknown {
    assertOpen();
    const spendable = isShielded() ? BALANCE : '0';
    const moved = isShielded() || shieldedFrom() < Infinity;
    return { transparent: moved ? '0' : BALANCE, shielded: moved ? BALANCE : '0', total: BALANCE, spendable, available: spendable };
  }

  async function shield(): Promise<unknown> {
    assertOpen();
    if (!(await windows.answer()) || sim.has('wallet-declined')) throw fail(NOIR_SHIELD_DECLINED);
    if (isShielded() || shieldedFrom() < Infinity) throw fail('At least 0.001 ZEC of confirmed transparent funds is required to shield.');
    return sim.change((w) => {
      w.shieldedFrom = sim.now() + Math.round(SHIELDED_AFTER_MS / speed);
      return zcashTxid(++w.seq);
    });
  }

  async function sign(message: string, o: { signingMode?: string } | undefined): Promise<unknown> {
    assertOpen();
    if (o?.signingMode !== 'current') throw fail('simulated: this wallet signs with the current address only');
    if (!(await windows.answer()) || sim.has('wallet-declined')) throw fail(NOIR_SIGN_DECLINED);
    const { key, address } = account();
    // Loaded only when somebody signs.
    const { secp256k1 } = await import('@noble/curves/secp256k1');
    const secret = sha256(stringToBytes(key), 'bytes');
    const s = secp256k1.sign(hexToBytes(zcashMessageHash(message)), secret);
    // 27 and the recovery bit, and 4 more for a compressed key.
    const signature = bytesToHex(Uint8Array.from([31 + s.recovery, ...s.toCompactRawBytes()])).slice(2);
    return { signature, pubkey: bytesToHex(secp256k1.getPublicKey(secret, true)).slice(2), address, signingMode: 'current' };
  }

  const provider = {
    async request({ method, params }: { method: string; params?: readonly unknown[] }): Promise<unknown> {
      if (sim.has('wallet-absent')) throw fail('simulated: Noir Wallet is not installed');
      switch (method) {
        case 'zcash_getAccounts':
          sim.count('walletAccount');
          return isOpen() ? addresses() : null;
        case 'zcash_requestAccounts':
          sim.count('walletConnect');
          return connect();
        case 'zcash_getBalance':
          sim.count('walletBalance');
          return balance();
        case 'zcash_getMaxTransfer':
          sim.count('walletMaximum');
          return maximum();
        case 'zcash_sendTransaction':
          sim.count('walletSend');
          return send(params?.[0] as { to: string; amount: string });
        case 'zcash_signMessage':
          sim.count('walletSign');
          return sign(params?.[0] as string, params?.[1] as { signingMode?: string });
        case 'zcash_shieldFunds':
          sim.count('walletShield');
          return shield();
        case 'zcash_getPublicKey': // the adapter asks for it after a change of the account
          return null;
        default:
          throw fail(`simulated: ${method} is not part of the simulation`);
      }
    },
    on: (event: string, handler: (...args: unknown[]) => void) => void handlers.set(event, (handlers.get(event) ?? new Set()).add(handler)),
    removeListener: (event: string, handler: (...args: unknown[]) => void) => void handlers.get(event)?.delete(handler),
  };
  const version = (): string => (sim.has('wallet-own-window-only') ? '2.3.0' : 'simulated');
  const wallet = noirWallet(new NoirZcashWalletAdapter({ network: 'mainnet', provider: provider as NoirZcashProvider }), version);
  return {
    wallet: { ...wallet, detect: async () => !sim.has('wallet-absent') },
    tell: (event, payload) => {
      for (const h of handlers.get(event) ?? []) h(payload);
    },
    addresses,
  };
}

const EVM_ACCOUNT = patternedAccount('51');
const EVM_WALLET = { id: 'simulated-evm-wallet', label: 'Simulated EVM wallet' };

export function simulatedEvm(sim: Sim, windows: WalletWindows): { evm: EvmWallets; listChanged(): void } {
  const listeners = new Set<() => void>();
  const provider: Eip1193 = {
    async request({ method, params }) {
      switch (method) {
        case 'eth_chainId':
          return numberToHex(BNB_CHAIN_ID);
        case 'wallet_switchEthereumChain':
          return null;
        case 'eth_accounts':
          return [EVM_ACCOUNT];
        case 'eth_requestAccounts':
          sim.count('evmConnect');
          return [EVM_ACCOUNT];
        case 'eth_sendTransaction': {
          sim.count('evmSend');
          if (!(await windows.answer()) || sim.has('evm-declined')) throw fail('simulated: declined in the wallet', 4001);
          const { to, data } = (params as [{ to: Address; data: Hex }])[0];
          const hash = sendToChain(sim, to, data);
          return sim.has('evm-no-hash') ? HOSTILE_TEXT : hash;
        }
        default:
          throw fail(`simulated: ${method} is not part of the simulation`, 4200);
      }
    },
  };
  const evm = evmWallets({
    list: () => (sim.has('evm-absent') ? [] : [EVM_WALLET]),
    find: (id) => (id === EVM_WALLET.id && !sim.has('evm-absent') ? provider : null),
    onChange(listener) {
      const l = (): void => listener();
      listeners.add(l);
      return () => void listeners.delete(l);
    },
  });
  return {
    evm,
    listChanged: () => {
      for (const l of [...listeners]) l();
    },
  };
}
