// Shielding from the pay page (docs/SESSION.md section 5.9).
import { describe, expect, test } from 'vitest';
import { LIMITS } from '../../src/config.js';
import { NOIR_SHIELD_DECLINED, readBalance } from '../../src/rules.js';
import { settled } from '../clock.js';
import { OTHER, TXID_2, later, walletError, world, type World } from './world.js';

const holds = (available: string, transparent: string) => async (): Promise<unknown> => ({ available, shielded: available, transparent });
/** All ZEC of the wallet is transparent. */
async function open(change: (w: World) => void = () => {}): Promise<World> {
  const w = world();
  w.balance = holds('0', '1.5');
  await w.ready();
  expect(w.snap()).toMatchObject({ wallet: { enough: 'after-shielding' }, shield: { at: 'idle', notice: null } });
  change(w);
  return w;
}
const notice = (w: World): string | null => {
  const { shield } = w.snap();
  return shield.at === 'idle' ? (shield.notice?.code ?? null) : `at ${shield.at}`;
};

describe('whether shielding would help', () => {
  const zat = 5_000_000n;
  test.each([
    ['1.5', '0', 'yes'],
    ['0.05', '9', 'yes'],
    ['0', '1.5', 'after-shielding'],
    ['0.049', '0.0017', 'after-shielding'],
    ['0', '0.05066', 'after-shielding'],
    // The fees would eat it.
    ['0', '0.05065999', 'no'],
    ['0', '0.05', 'no'],
    // Less than the wallet shields.
    ['0.04999999', '0.00099999', 'no'],
    ['0', '0', 'no'],
  ])('%s shielded and %s transparent: %s', (available, transparent, said) => expect(readBalance({ available, transparent }, zat)).toBe(said));
  test('what the wallet can spend decides, and not only what it calls available', () => {
    // 0.0503 ZEC pay 0.05 ZEC, although the wallet calls only 0.04984 available: nothing needs to be shielded for that.
    expect(readBalance({ available: '0.04984', spendable: '0.0503', transparent: '1' }, zat)).toBe('unknown');
    expect(readBalance({ available: '0.04966', spendable: '0.05012', transparent: '1' }, zat)).toBe('after-shielding');
    expect(readBalance({ available: '0.04966', spendable: '0.05012', transparent: '0' }, zat)).toBe('no');
  });
  test('shielded funds that wait for their confirmations are no reason to shield more', () => {
    expect(readBalance({ available: '0', spendable: '0', shielded: '1', transparent: '1' }, zat)).toBe('unknown');
  });
  test('whatever is offered is enough afterwards, by the wallet\'s own count', () => {
    for (let open = 5_000_000n; open < 5_100_000n; open += 1_000n) {
      const zec = (z: bigint): string => `0.${z.toString().padStart(8, '0')}`;
      if (readBalance({ available: '0', spendable: '0', transparent: zec(open) }, zat) !== 'after-shielding') continue;
      const spendable = open - 18_000n;
      expect(readBalance({ available: zec(spendable - 46_000n), spendable: zec(spendable), transparent: '0' }, zat)).toBe('yes');
    }
  });
  test('a transparent part that cannot be read offers nothing', () => {
    for (const transparent of [undefined, null, 7, '-1', '1e9', {}]) expect(readBalance({ available: '0', transparent }, zat)).toBe('no');
    expect(readBalance({ transparent: '5' }, zat)).toBe('unknown');
  });
});

describe('shielding from the page', () => {
  test('the wallet shields, the balance is looked at until the funds can be spent, and then the payment goes on', async () => {
    const w = await open();
    await w.session.shield();
    expect(w.snap().shield).toMatchObject({ at: 'moving', txid: TXID_2 });
    w.balance = holds('0', '0');
    const asked = w.count('wallet.balance');
    await w.clock.advance(3 * LIMITS.shieldAgainMs);
    expect(w.count('wallet.balance') - asked).toBeGreaterThanOrEqual(2);
    expect(w.snap()).toMatchObject({ wallet: { enough: 'no' }, shield: { at: 'moving' } });
    w.balance = holds('1.4', '0');
    await w.clock.advance(LIMITS.shieldAgainMs + 1000);
    expect(w.snap()).toMatchObject({ wallet: { enough: 'yes' }, shield: { at: 'idle', notice: null } });
    // The address held transparent funds, so it has a history (P6).
    expect(w.codes()).toEqual(['HISTORY_ACCEPT']);
    w.session.acceptHistory(true);
    await w.session.pay();
    w.pay('sent');
    expect(w.count('wallet.shield')).toBe(1);
  });

  const ends: Array<[string, () => Promise<unknown>, string]> = [
    ['declined', async () => Promise.reject(walletError(NOIR_SHIELD_DECLINED, -32603)), 'SHIELD_DECLINED'],
    ['refused by the wallet', async () => Promise.reject(walletError('Wallet is syncing. Please wait.', -32603)), 'SHIELD_FAILED'],
    ['no answer in time', async () => Promise.reject(walletError('Noir Wallet request timed out.', 4900)), 'SHIELD_UNKNOWN'],
    ['an answer that is no transaction id', async () => ({ ok: true }), 'SHIELD_UNKNOWN'],
  ];
  test.each(ends)('%s: the page says so and offers it again', async (_name, shield, code) => {
    const w = await open((x) => (x.shield = shield));
    await w.session.shield();
    expect(notice(w)).toBe(code);
    await settled();
    expect(w.snap().wallet).toMatchObject({ enough: 'after-shielding' });
    w.shield = async () => TXID_2;
    await w.session.shield();
    expect(notice(w)).toBe('at moving');
  });

  test('P1 a refusal that names an amount shows no digit of it', async () => {
    const w = await open((x) => (x.shield = async () => Promise.reject(walletError('Only 1.23456 ZEC of 7.65432 can move', -32603))));
    await w.session.shield();
    expect(JSON.stringify(w.snap().shield)).not.toMatch(/1\.23|7\.65/);
  });

  test('does nothing when the shielded funds are enough, when nothing would help, and before the wallet is connected', async () => {
    for (const balance of [holds('1', '1'), holds('0', '0.01'), async () => null]) {
      const w = world();
      w.balance = balance;
      w.session.start();
      await w.session.shield();
      await w.ready();
      await w.session.shield();
      expect(w.count('wallet.shield')).toBe(0);
    }
  });

  test('M12 while the wallet has the question it is asked nothing else, and nothing can be paid', async () => {
    const answer = later<unknown>();
    const w = await open((x) => (x.shield = () => answer.promise));
    w.session.acceptHistory(true);
    const shielding = w.session.shield();
    await settled();
    expect(w.snap()).toMatchObject({ shield: { at: 'wallet' }, walletBusy: true });
    expect(w.codes()).toEqual(['WALLET_BUSY']);
    await w.session.pay();
    void w.session.shield();
    w.walletListeners.forEach((l) => l());
    w.visibleListeners.forEach((l) => l());
    await w.clock.advance(2 * LIMITS.quoteRefreshMs);
    expect(w.calls.filter((c) => c.startsWith('wallet.')).at(-1)).toBe('wallet.shield');
    expect(w.count('wallet.shield')).toBe(1);
    answer.resolve(TXID_2);
    await shielding;
    await settled();
    expect(w.calls.filter((c) => c.startsWith('wallet.')).at(-1)).not.toBe('wallet.shield');
    expect(w.codes()).toEqual([]);
  });

  test('a press that is under way is not disturbed', async () => {
    const price = later<unknown>();
    const w = await open((x) => (x.maximum = () => price.promise));
    w.session.acceptHistory(true);
    const paying = w.session.pay();
    await settled();
    await w.session.shield();
    expect(w.count('wallet.shield')).toBe(0);
    price.resolve({ maxAmount: '0' });
    await paying;
    expect(w.notice()).toBe('NOT_ENOUGH');
  });

  test('what is under way ends with another account, and after a while', async () => {
    const other = await open();
    await other.session.shield();
    other.account = OTHER;
    other.walletListeners.forEach((l) => l());
    await other.clock.advance(2000);
    expect(notice(other)).toBeNull();

    const w = await open();
    await w.session.shield();
    w.balance = holds('0', '0');
    await w.clock.advance(LIMITS.shieldWaitMs + 2000);
    expect(notice(w)).toBeNull();
    const asked = w.count('wallet.balance');
    await w.clock.advance(3 * LIMITS.shieldAgainMs);
    expect(w.count('wallet.balance') - asked).toBeLessThanOrEqual(1);
  });

  test('a transaction that never gets into a block: the page says that it is not known, and shielding is offered again', async () => {
    const w = await open();
    await w.session.shield();
    await w.clock.advance(LIMITS.shieldWaitMs - 1000);
    expect(notice(w)).toBe('at moving');
    await w.clock.advance(3000);
    expect(notice(w)).toBe('SHIELD_UNKNOWN');
    await w.session.shield();
    expect(w.count('wallet.shield')).toBe(2);
  });
});
