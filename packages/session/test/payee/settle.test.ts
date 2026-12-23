import { MULTICALL3 } from '@zecpay/core';
import { decodeFunctionData, multicall3Abi, type Hex } from 'viem';
import { describe, expect, it } from 'vitest';
import { factsOf } from '../../src/links.js';
import { createSettleSession } from '../../src/payee/settle.js';
import type { SettleView } from '../../src/types.js';
import { settled, testClock } from '../clock.js';
import { DEPLOYMENT, ORIGIN, OTHER_PAYEE, PAYEE, fakeChain, fakeEvm, hashOf, terms, usdt } from './world.js';

const T = (n: number, payee = PAYEE) => terms({ salt: hashOf(n), payee });
const facts = (n: number, payee = PAYEE) => factsOf(T(n, payee), DEPLOYMENT, ORIGIN);

function setup(wallets?: string[]) {
  const chain = fakeChain();
  const clock = testClock();
  const e = fakeEvm(chain, wallets);
  const session = createSettleSession({ deployment: DEPLOYMENT, ports: { simulated: false, bnb: chain.bnb, clock, evm: e.evm } });
  const views: SettleView[] = [];
  session.subscribe(() => views.push(session.getSnapshot().settle));
  for (let n = 1; n < 60; n++) chain.learn(T(n));
  const now = () => session.getSnapshot().settle;
  const code = () => {
    const v = now();
    return v.at === 'idle' ? v.notice?.code : v.at;
  };
  return { chain, clock, e, session, views, now, code };
}
const rejected = (code: number) => Object.assign(new Error('User rejected the request.'), { code });

describe('which wallet', () => {
  it('takes the only one, asks when there are several, and follows the list', () => {
    const w = setup(['w1']);
    w.session.start();
    expect(w.session.getSnapshot().picked).toBe('w1');
    w.e.announce(['w1', 'w2']);
    expect(w.session.getSnapshot()).toMatchObject({ picked: null, wallets: [{ id: 'w1' }, { id: 'w2' }] });
    w.session.pick('w2');
    expect(w.session.getSnapshot().picked).toBe('w2');
    w.session.pick('nobody');
    expect(w.session.getSnapshot().picked).toBeNull();
    w.session.pick('w2');
    w.e.announce(['w1', 'w3']);
    expect(w.session.getSnapshot().picked).toBeNull();
    w.session.stop();
    expect(w.e.listeners.size).toBe(0);
  });
  it('asks nobody without a picked wallet', async () => {
    const none = setup([]);
    await none.session.settle([facts(1)]);
    expect(none.code()).toBe('WALLET_NONE');
    const several = setup(['w1', 'w2']);
    await several.session.settle([facts(1)]);
    expect(several.code()).toBe('WALLET_PICK');
  });
});

describe('settling', () => {
  it('one invoice: settle on the pinned factory, and the result from its event', async () => {
    const w = setup();
    w.chain.deliver(T(1), usdt('25'));
    await w.session.settle([facts(1)]);
    const v = w.now();
    expect(v).toMatchObject({ at: 'done', results: [{ invoiceId: facts(1).invoiceId, swept: usdt('25'), totalPaid: usdt('25') }] });
    expect(w.e.sent.map((t) => t.to)).toEqual([DEPLOYMENT.factory]);
    expect(w.chain.balance(PAYEE)).toBe(usdt('25'));
    expect(w.views.map((x) => x.at)).toEqual(['preparing', 'wallet', 'confirming', 'done']);
    expect(w.views[1]).toEqual({ at: 'wallet', askedAt: w.clock.now() });
    w.session.reset();
    expect(w.now()).toEqual({ at: 'idle', notice: null });
  });
  it('names the requests it is about: all that were asked for, and from the wallet on those for which money waits', async () => {
    const w = setup();
    const ids: Array<[string, number[]]> = [];
    const which = new Map([1, 2, 3].map((n) => [facts(n).invoiceId as string, n]));
    w.session.subscribe(() => {
      const { settle, settling } = w.session.getSnapshot();
      ids.push([settle.at, settling.map((id) => which.get(id) ?? 0)]);
    });
    w.chain.deliver(T(1));
    w.chain.deliver(T(3));
    await w.session.settle([facts(1), facts(2), facts(3), facts(1)]);
    expect(ids).toEqual([['preparing', [1, 2, 3]], ['wallet', [1, 3]], ['confirming', [1, 3]], ['done', [1, 3]]]);
    w.session.reset();
    expect(w.session.getSnapshot().settling).toEqual([]);
    await w.session.settle([facts(2)]);
    expect(w.session.getSnapshot()).toMatchObject({ settle: { at: 'idle', notice: { code: 'NOTHING_WAITING' } }, settling: [] });
  });
  it('a second part: what this transaction moved and the total are two numbers', async () => {
    const w = setup();
    w.chain.deliver(T(1), usdt('10'));
    await w.session.settle([facts(1)]);
    w.chain.deliver(T(1), usdt('15'));
    await w.session.settle([facts(1)]);
    expect(w.now()).toMatchObject({ results: [{ swept: usdt('15'), totalPaid: usdt('25') }] });
  });
  it('several: one aggregate3 with allowFailure, only those with something waiting, a result for each one asked for', async () => {
    const w = setup();
    w.chain.deliver(T(1), usdt('25'));
    w.chain.deliver(T(3, OTHER_PAYEE), usdt('5'));
    await w.session.settle([facts(1), facts(2), facts(3, OTHER_PAYEE), facts(1)]);
    expect(w.now()).toMatchObject({
      at: 'done',
      results: [
        { invoiceId: facts(1).invoiceId, swept: usdt('25'), totalPaid: usdt('25') },
        { invoiceId: facts(2).invoiceId, swept: null, totalPaid: 0n },
        { invoiceId: facts(3, OTHER_PAYEE).invoiceId, swept: usdt('5'), totalPaid: usdt('5') },
      ],
    });
    const tx = w.e.sent[0];
    expect(tx?.to).toBe(MULTICALL3);
    const call = decodeFunctionData({ abi: multicall3Abi, data: tx?.data as Hex });
    expect(call.functionName).toBe('aggregate3');
    expect((call.args[0] as ReadonlyArray<{ target: string; allowFailure: boolean }>).map((c) => [c.target, c.allowFailure])).toEqual([[DEPLOYMENT.factory, true], [DEPLOYMENT.factory, true]]);
    expect([w.chain.balance(PAYEE), w.chain.balance(OTHER_PAYEE)]).toEqual([usdt('25'), usdt('5')]);
  });
  it('one of a batch was settled by someone else first: that one moved nothing, the other did', async () => {
    const w = setup();
    w.chain.deliver(T(1));
    w.chain.deliver(T(2));
    w.e.on.beforeAsked = async () => {
      w.e.on.beforeAsked = undefined;
      const other = createSettleSession({ deployment: DEPLOYMENT, ports: { simulated: false, bnb: w.chain.bnb, clock: w.clock, evm: w.e.evm } });
      await other.settle([facts(1)]);
    };
    await w.session.settle([facts(1), facts(2)]);
    expect(w.now()).toMatchObject({ results: [{ swept: null, totalPaid: usdt('25') }, { swept: usdt('25'), totalPaid: usdt('25') }] });
  });
  it('an event of another contract or of another invoice counts for nothing', async () => {
    const w = setup();
    w.chain.deliver(T(1));
    w.e.on.answer = async (tx) => {
      const hash = w.chain.execute(tx);
      const receipt = w.chain.receipts.get(hash);
      for (const log of receipt?.logs ?? []) log.address = OTHER_PAYEE;
      receipt?.logs.push({ ...receipt.logs[0] } as never, null as never);
      return hash;
    };
    await w.session.settle([facts(1)]);
    expect(w.now()).toMatchObject({ at: 'done', results: [{ swept: null, totalPaid: usdt('25') }] });
  });
  it('nothing waiting, too many, or an unread chain: no wallet is opened', async () => {
    const w = setup();
    await w.session.settle([facts(1)]);
    expect(w.code()).toBe('NOTHING_WAITING');
    await w.session.settle([]);
    expect(w.code()).toBe('NOTHING_WAITING');
    await w.session.settle(Array.from({ length: 51 }, (_, i) => facts(i + 1)));
    expect(w.code()).toBe('TOO_MANY');
    w.chain.fault.down = 'rpc down';
    await w.session.settle([facts(1)]);
    expect(w.code()).toBe('CHAIN_UNREAD');
    expect(w.e.sent).toEqual([]);
  });
  it('takes 50', async () => {
    const w = setup();
    for (let n = 1; n <= 50; n++) w.chain.deliver(T(n));
    await w.session.settle(Array.from({ length: 50 }, (_, i) => facts(i + 1)));
    const v = w.now();
    expect(v.at === 'done' && v.results.every((r) => r.swept === usdt('25'))).toBe(true);
  });
  it('a second press while one is under way does nothing, and reset neither', async () => {
    const w = setup();
    w.chain.deliver(T(1));
    let answer: (h: Hex) => void = () => {};
    w.e.on.answer = () => new Promise<Hex>((r) => (answer = r));
    const first = w.session.settle([facts(1)]);
    await w.session.settle([facts(1)]);
    await settled();
    await w.session.settle([facts(1)]);
    w.session.reset();
    expect(w.now().at).toBe('wallet');
    expect(w.e.sent).toHaveLength(1);
    answer(w.chain.execute(w.e.sent[0] as never));
    await first;
    expect(w.now().at).toBe('done');
  });
});

describe('failures', () => {
  it('before the wallet had the transaction: nothing was sent', async () => {
    const w = setup();
    w.chain.deliver(T(1));
    for (const step of ['prepare', 'beforeAsked'] as const) {
      w.e.on[step] = async () => {
        throw new Error('wrong chain\u202e');
      };
      await w.session.settle([facts(1)]);
      const v = w.now();
      expect(v).toMatchObject({ at: 'idle', notice: { code: 'NOT_SENT', text: expect.stringContaining('Nothing was sent') } });
      expect(JSON.stringify(v)).not.toContain('\u202e');
      w.e.on[step] = undefined;
    }
    w.e.on.prepare = async () => {
      throw rejected(4001);
    };
    await w.session.settle([facts(1)]);
    expect(w.code()).toBe('DECLINED');
    expect(w.e.sent).toEqual([]);
  });
  it('after it: a decline is certain, everything else is unclear', async () => {
    const w = setup();
    w.chain.deliver(T(1));
    w.e.on.answer = async () => {
      throw rejected(4001);
    };
    await w.session.settle([facts(1)]);
    expect(w.code()).toBe('DECLINED');
    w.e.on.answer = async () => {
      throw rejected(-32603);
    };
    await w.session.settle([facts(1)]);
    const v = w.now();
    expect(v).toMatchObject({ at: 'unclear', hash: null });
    expect(JSON.stringify(v)).not.toContain('othing was sent');
    // Settling again is allowed and does no harm.
    w.e.on.answer = undefined;
    await w.session.settle([facts(1)]);
    expect(w.now().at).toBe('done');
  });
  it('sent and not confirmed: unclear, with the hash', async () => {
    const w = setup();
    w.chain.deliver(T(1));
    w.e.on.answer = async () => hashOf(0xdead);
    await w.session.settle([facts(1)]);
    expect(w.now()).toMatchObject({ at: 'unclear', hash: hashOf(0xdead), text: expect.stringContaining(hashOf(0xdead)) });
  });
  it('reverted because someone else settled it first: says so', async () => {
    const w = setup();
    w.chain.deliver(T(1));
    w.e.on.answer = async (tx) => {
      w.chain.execute(tx);
      return w.chain.execute(tx);
    };
    await w.session.settle([facts(1)]);
    expect(w.now()).toMatchObject({ at: 'idle', notice: { code: 'ALREADY_SETTLED', text: expect.stringContaining('moved nothing') } });
  });
  it('failed or cancelled while the money still waits, or with a chain that cannot be read: says that', async () => {
    const w = setup();
    w.chain.deliver(T(1));
    const failed = { status: 'reverted', transactionHash: hashOf(1), blockNumber: 1n, logs: [] };
    w.e.on.answer = async () => hashOf(1);
    w.chain.receipts.set(hashOf(1), failed);
    await w.session.settle([facts(1)]);
    expect(w.now()).toMatchObject({ notice: { code: 'STILL_WAITING', text: expect.stringContaining('failed') } });

    w.chain.raw.waitForTransactionReceipt = async (a: { onReplaced(r: { reason: string }): void }) => {
      a.onReplaced({ reason: 'cancelled' });
      return { ...failed, status: 'success' };
    };
    await w.session.settle([facts(1)]);
    expect(w.now()).toMatchObject({ notice: { code: 'STILL_WAITING', text: expect.stringContaining('cancelled') } });

    w.chain.raw.waitForTransactionReceipt = async () => {
      w.chain.fault.down = 'rpc down';
      return failed;
    };
    await w.session.settle([facts(1)]);
    expect(w.code()).toBe('STATE_UNREAD');
  });
});
