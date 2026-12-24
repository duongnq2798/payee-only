// Everything a wallet for BNB Chain is asked, with every field, and what comes of each of its answers. Recorded with a
// wallet client of viem that had all its actions: a wallet must see no difference.
import type { Address, Hex } from 'viem';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { announcedProviders, evmWallets, type Eip1193 } from '../../src/browser/evm.js';
import { fakeWindow } from './fakes.js';
import { ended, errorLines, errorSeen, untilEnded } from './record.js';

const ACCOUNT = '0x5151515151515151515151515151515151515151' as Address;
const FACTORY = '0xfafafafafafafafafafafafafafafafafafafafa' as Address;
const HASH: Hex = `0x${'ab'.repeat(32)}`;
type Answers = Record<string, () => unknown>;

function wallet(answers: Answers) {
  const asked: string[] = [];
  const sent: unknown[] = [];
  const usual: Answers = { eth_chainId: () => '0x38', eth_accounts: () => [ACCOUNT], eth_requestAccounts: () => [ACCOUNT], wallet_switchEthereumChain: () => null, eth_sendTransaction: () => HASH, ...answers };
  const provider: Eip1193 = {
    async request(a) {
      // With the fields that hold nothing: a wallet can see those too.
      asked.push(JSON.stringify(a, (_, v: unknown) => (v === undefined ? 'undefined' : v)));
      if (a.method === 'eth_sendTransaction') sent.push(a.params);
      const reply = usual[a.method];
      if (!reply) throw Object.assign(new Error(`the method ${a.method} does not exist`), { code: -32601 });
      return reply();
    },
  };
  return { evm: evmWallets(announcedProviders(fakeWindow({ ethereum: provider }))), asked, sent };
}

beforeEach(() => void vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], now: 1_800_000_000_000 }));
afterEach(() => void vi.useRealTimers());

const prepare = async (answers: Answers) => {
  const { evm, asked } = wallet(answers);
  const end = await untilEnded(ended(evm.prepare('injected')));
  return { asked, ...('error' in end ? { error: errorSeen(end.error), lines: errorLines(end.error) } : end) };
};
const send = async (answers: Answers) => {
  const { evm, asked, sent } = wallet(answers);
  let handedOver = 0;
  const end = await untilEnded(ended(evm.send({ id: 'injected', account: ACCOUNT, tx: { to: FACTORY, data: '0x1234' }, asked: () => handedOver++ })));
  return { asked, sent, handedOver, ...('error' in end ? { error: errorSeen(end.error), lines: errorLines(end.error) } : end) };
};
/** Without what the lines say too: the long texts of viem are written down once, below. */
const short = <T extends object>(r: T): object => ({ ...r, sent: undefined, error: undefined });
const fails = (code: number, message: string) => () => {
  throw Object.assign(new Error(message), { code });
};
/** The errors a wallet can give, by EIP-1193, EIP-1474 and EIP-3085, one without a code, and one of no known kind. */
const FAILURES: Array<[string, () => never]> = [
  ...([4001, 4100, 4200, 4900, 4901, 5000, -32700, -32600, -32601, -32602, -32603, -32000, -32001, -32002, -32003, -32004, -32005, -32006, 12345] as const).map((code): [string, () => never] => [String(code), fails(code, 'simulated words') as () => never]),
  ['no code', () => { throw new Error('simulated words'); }],
  ['a text', () => { throw 'simulated words'; }],
];

describe('connecting', () => {
  test('on BNB Chain', async () => expect(await prepare({})).toMatchSnapshot());
  test('the account comes back in the form with capitals', async () => {
    const { answer } = (await prepare({ eth_requestAccounts: () => ['0xfb6916095ca1df60bb79ce92ce3ea74c37c5d359'] })) as { answer: unknown };
    expect(answer).toBe('0xfB6916095ca1df60bB79Ce92cE3Ea74c37c5d359');
  });
  test('without an account', async () => expect(await prepare({ eth_requestAccounts: () => [] })).toMatchSnapshot());
  test('with an account that is no address', async () => expect(await prepare({ eth_requestAccounts: () => ['me'] })).toMatchSnapshot());
  test('still on another chain after the switch', async () => expect(await prepare({ eth_chainId: () => '0x1' })).toMatchSnapshot());
  test('a wallet that does not know BNB Chain is told all about it', async () => {
    let known = false;
    expect(
      await prepare({ wallet_switchEthereumChain: () => (known ? null : fails(4902, 'Unrecognized chain ID')()), wallet_addEthereumChain: () => ((known = true), null) }),
    ).toMatchSnapshot();
  });
  test('and refuses it', async () => {
    expect(await prepare({ wallet_switchEthereumChain: fails(4902, 'Unrecognized chain ID'), wallet_addEthereumChain: fails(4001, 'User rejected the request.') })).toMatchSnapshot();
  });
  test.each(FAILURES)('the question for the account fails: %s', async (_, reply) => expect(short(await prepare({ eth_requestAccounts: reply }))).toMatchSnapshot());
  test.each(FAILURES)('the switch fails: %s', async (_, reply) => expect(short(await prepare({ wallet_switchEthereumChain: reply }))).toMatchSnapshot());
  test('the chain id cannot be read', async () => expect(await prepare({ eth_chainId: fails(-32603, 'simulated words') })).toMatchSnapshot());
});

describe('the transaction that settles', () => {
  test('its fields, and what is asked around it', async () => {
    const r = await send({});
    // No gas, no fee, no nonce and no chain id: the wallet decides the first three, and was asked for the last just before.
    expect(r.sent).toEqual([[{ from: ACCOUNT, to: FACTORY, data: '0x1234', value: '0x0' }]]);
    expect(r).toMatchSnapshot();
  });
  test('on another chain', async () => expect(await send({ eth_chainId: () => '0x1' })).toMatchSnapshot());
  test('the wallet changes its chain between the two looks at it', async () => {
    let n = 0;
    expect(await send({ eth_chainId: () => (++n === 1 ? '0x38' : '0x1') })).toMatchSnapshot();
  });
  test('without an account now', async () => expect(await send({ eth_accounts: () => [] })).toMatchSnapshot());
  test('for another account now', async () => expect(await send({ eth_accounts: () => [FACTORY] })).toMatchSnapshot());
  test('the accounts cannot be read', async () => expect(await send({ eth_accounts: fails(4100, 'simulated words') })).toMatchSnapshot());
  test('an answer that is no hash', async () => expect(await send({ eth_sendTransaction: () => null })).toMatchSnapshot());
  test.each(FAILURES)('the wallet fails: %s', async (_, reply) => {
    const r = await send({ eth_sendTransaction: reply });
    expect(r.handedOver).toBe(1);
    expect(short(r)).toMatchSnapshot();
  });
  test('every word and field of an error', async () => expect(await send({ eth_sendTransaction: fails(-32000, 'insufficient funds for gas') })).toMatchSnapshot());
});
