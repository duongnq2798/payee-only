// ZEC that came from an exchange lies at the transparent address of the wallet. The payer moves it into the shielded funds
// of the same wallet from here, and pays after that (docs/SESSION.md section 5.9). No money leaves the wallet, so nothing of
// the send lock is needed: a second try finds nothing to move.
import { LIMITS } from '../config.js';
import { isRecent, txidFrom, walletWords } from '../rules.js';
import { note } from '../texts.js';
import type { ShieldView } from '../types.js';
import { setWalletWindow, type PayContext } from './context.js';
import type { Prepare } from './prepare.js';
import { gaveNoAnswer, saysDeclined } from './wallet-answers.js';

export interface Shield {
  shield(): Promise<void>;
  /** While the funds are under way the wallet is asked for its balance again, and it ends when they can be spent. */
  look(): void;
}

export function createShield(c: PayContext, prepare: Prepare): Shield {
  const { ports, live } = c;
  const show = (shield: ShieldView): void => live.set({ shield });
  /** The account whose funds are under way, and when its balance was last asked for. */
  let moving = { account: '', askedAt: 0 };

  async function ask(): Promise<ShieldView> {
    let answer: unknown;
    try {
      answer = await ports.wallet.shield();
    } catch (e) {
      if (saysDeclined(e, 'shield')) return { at: 'idle', notice: note('SHIELD_DECLINED') };
      return { at: 'idle', notice: gaveNoAnswer(e) ? note('SHIELD_UNKNOWN') : note('SHIELD_FAILED', walletWords(e)) };
    }
    const txid = txidFrom(answer);
    return txid ? { at: 'moving', txid, since: ports.clock.now() } : { at: 'idle', notice: note('SHIELD_UNKNOWN') };
  }

  return {
    async shield() {
      const { wallet, pay, shield } = live.get();
      if (!c.started || c.pressing || c.walletAsked || c.walletWindow || pay.at !== 'idle' || shield.at !== 'idle') return;
      if (wallet.at !== 'connected' || wallet.enough !== 'after-shielding') return;
      c.lastAct = ports.clock.now();
      setWalletWindow(c, true);
      show({ at: 'wallet' });
      const next = await ask();
      setWalletWindow(c, false);
      moving = { account: wallet.transparent, askedAt: ports.clock.now() };
      show(next);
      prepare.balanceChanged();
    },
    look() {
      const { shield, wallet } = live.get();
      if (shield.at !== 'moving') return;
      const now = ports.clock.now();
      const other = wallet.at === 'connected' && wallet.transparent !== moving.account;
      if (other || (wallet.at === 'connected' && wallet.enough === 'yes')) return show({ at: 'idle', notice: null });
      // The transaction can have expired without a block. Then the funds are transparent as before, and the payer can shield again.
      if (!isRecent(shield.since, now, LIMITS.shieldWaitMs)) return show({ at: 'idle', notice: wallet.at === 'connected' && wallet.enough === 'after-shielding' ? note('SHIELD_UNKNOWN') : null });
      if (!ports.page.visible() || isRecent(moving.askedAt, now, LIMITS.shieldAgainMs - 1)) return;
      moving.askedAt = now;
      prepare.balanceChanged();
    },
  };
}
