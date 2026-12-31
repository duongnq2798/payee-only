// The switches of the simulation. They belong to the page that set them, all but 'bridge-still'; what they caused stays
// in the world.

export type SimulatedFault =
  // The simulated Noir Wallet
  | 'wallet-absent'
  /** The wallet says that it is version 2.3.0, which cannot confirm a payment in its side panel. It answers as before. */
  | 'wallet-own-window-only'
  | 'wallet-locked'
  | 'wallet-wrong-network'
  | 'wallet-connect-declined'
  /** The text and the code of Noir Wallet 2.3.0 for a declined payment, and for a declined question to sign or to shield. Nothing is sent. */
  | 'wallet-declined'
  /** The wallet ends the payment because it has not finished syncing, in the words of Noir Wallet 2.3.0. Nothing is sent. */
  | 'wallet-not-synced'
  /** The wallet names a transaction id, but no block ever takes the payment and no source knows it: it expires. */
  | 'wallet-expires'
  /** An error the app does not know, with hidden characters in it. Nothing is sent. */
  | 'wallet-error'
  /** The payment goes out; the answer is no transaction id. */
  | 'wallet-no-txid'
  /** The payment goes out; the page gets the time-out error of Noir Wallet 2.3.0. */
  | 'wallet-answer-lost'
  /** Every window stays open until `clear` or `releaseWallet`. */
  | 'wallet-no-answer'
  /** The wallet names another account when it is asked, without having told the page of a change. */
  | 'wallet-other-account'
  /** All ZEC of the wallet is transparent until the payer shields it, as after a withdrawal from an exchange. */
  | 'wallet-transparent-only'
  | 'maximum-unreadable'
  | 'maximum-too-low'
  // The simulated route
  | 'route-pair-missing'
  | 'route-paused'
  | 'route-busy'
  | 'route-unreachable'
  | 'quote-other-recipient'
  /** A dry request is answered with a deposit address. */
  | 'quote-dry-deposit'
  /** Payments that are not delivered yet, and every new one, end refunded. */
  | 'route-refund'
  | 'route-failure'
  /** Something between the page and the route puts another deposit address into every real quote. */
  | 'quote-swapped'
  /** Half of the next payment arrives at the deposit address. */
  | 'route-short'
  | 'status-unreadable'
  /** The status can be read, its hash lists cannot. */
  | 'status-bad-hashes'
  // The simulated bridge that credits ZEC
  /**
   * It records nothing until the fault is cleared, for every page over the same store. A look finds that at once; after a
   * simulated payment that it has just credited, LIMITS.bridgeQuietMs later.
   */
  | 'bridge-still'
  | 'bridge-unreadable'
  // The simulated BNB Chain and the wallet for it
  | 'chain-unreadable'
  | 'no-factory'
  /** ZEC is worth a tenth more in the simulated pools than the route gives for it. */
  | 'market-apart'
  | 'payee-flagged'
  /** When the next settle is sent, someone else settles its first invoice just before. */
  | 'settled-by-other'
  | 'evm-absent'
  | 'evm-declined'
  /** The transaction goes out; the answer is no transaction hash. */
  | 'evm-no-hash'
  // The simulated public sources
  | 'zcash-down'
  | 'zcash-second-down'
  /** For every address but a deposit address, whose history is what was paid to it. */
  | 'history-found'
  | 'history-unreadable'
  /** The index that the list of the payee asks for a receipt. */
  | 'index-down';

/** How often each simulated service was asked by this page. */
export interface SimulatedCalls {
  walletConnect: number;
  walletAccount: number;
  walletBalance: number;
  walletMaximum: number;
  walletSend: number;
  walletSign: number;
  walletShield: number;
  routeTokens: number;
  routeQuoteDry: number;
  routeQuoteReal: number;
  routeStatus: number;
  routeSubmit: number;
  bridge: number;
  bnb: number;
  evmConnect: number;
  evmSend: number;
  zcash: number;
  history: number;
  index: number;
}
export const noCalls = (): SimulatedCalls => ({
  walletConnect: 0,
  walletAccount: 0,
  walletBalance: 0,
  walletMaximum: 0,
  walletSend: 0,
  walletSign: 0,
  walletShield: 0,
  routeTokens: 0,
  routeQuoteDry: 0,
  routeQuoteReal: 0,
  routeStatus: 0,
  routeSubmit: 0,
  bridge: 0,
  bnb: 0,
  evmConnect: 0,
  evmSend: 0,
  zcash: 0,
  history: 0,
  index: 0,
});

/** Text a simulated wallet chose: too long, with a character that turns the reading direction and a control character. */
export const HOSTILE_TEXT = `simulated: \u202E${'wallet-text '.repeat(20)}\u0007`;

/** The windows of both simulated wallets: an answer is given at once, or when the control lets it. */
export interface WalletWindows {
  /** True: the answer may be given. False: the simulation was reset while the window was open. */
  answer(): Promise<boolean>;
  open(): number;
  letGo(answered: boolean): void;
}
export function walletWindows(isHeld: () => boolean): WalletWindows {
  let waiting: Array<(answered: boolean) => void> = [];
  return {
    answer: () => (isHeld() ? new Promise((resolve) => waiting.push(resolve)) : Promise.resolve(true)),
    open: () => waiting.length,
    letGo(answered) {
      const all = waiting;
      waiting = [];
      for (const go of all) go(answered);
    },
  };
}
