// The cases. Each one is a rule of the contracts, sent as real transactions.
import { MULTICALL3 } from '@zecpay/core';
import { parseAbi, parseEventLogs, zeroAddress, type Hex } from 'viem';
import { artifact, call, FACTORY, FACTORY_ABI, retry, VAULT } from './chain.ts';
import { Bench, NATIVE, onChain, UNIT, type Bill } from './bench.ts';

export interface Case { id: string; group: string; title: string; run: (b: Bench) => Promise<void> }

const NOTHING = 'NothingToSettle';
const cases: Case[] = [];
let group = '';
let letter = 0;
let number = 0;
const section = (name: string): void => { group = name; letter += 1; number = 0; };
const add = (title: string, run: Case['run']): void => { number += 1; cases.push({ id: `${String.fromCharCode(64 + letter)}${number}`, group, title, run }); };
const BNB = 10n ** 14n; // 0.0001 test BNB: enough to see it move

section('Paying a bill');
add('The exact amount: paid, and all of it reaches the payee', async (b) => {
  const t = b.bill();
  await b.sameAddress(t);
  await b.pay(t, 100n * UNIT);
  b.reachedPayee(await b.settle(t), t, 100n * UNIT);
  await b.outcome(t, 'Paid', 100n * UNIT, 1);
  await b.balance('left at the address', t.address, 0n);
});
add('Too little, then the rest: partial, then paid', async (b) => {
  const t = b.bill();
  await b.pay(t, 40n * UNIT, 'pay 40 of 100');
  await b.settle(t);
  await b.outcome(t, 'Partial', 40n * UNIT, 1);
  await b.pay(t, 60n * UNIT, 'pay the other 60');
  b.reachedPayee(await b.settle(t), t, 60n * UNIT);
  await b.outcome(t, 'Paid', 100n * UNIT, 2);
});
add('One base unit short is not paid', async (b) => {
  const t = b.bill();
  await b.pay(t, 100n * UNIT - 1n);
  await b.settle(t);
  await b.outcome(t, 'Partial', 100n * UNIT - 1n, 1);
});
add('Too much: everything goes to the payee, nothing stays behind', async (b) => {
  const t = b.bill();
  await b.pay(t, 130n * UNIT);
  b.reachedPayee(await b.settle(t), t, 130n * UNIT);
  await b.outcome(t, 'Overpaid', 130n * UNIT, 1);
  await b.balance('left at the address', t.address, 0n);
});
add('Two payments, one settle', async (b) => {
  const t = b.bill();
  await b.pay(t, 30n * UNIT, 'pay 30');
  await b.pay(t, 70n * UNIT, 'pay 70');
  b.reachedPayee(await b.settle(t), t, 100n * UNIT);
  await b.outcome(t, 'Paid', 100n * UNIT, 1);
});
add('A stranger settles one base unit first: the real payment still counts', async (b) => {
  const t = b.bill();
  await b.pay(t, 1n, 'one base unit arrives');
  await b.settle(t);
  await b.pay(t, 100n * UNIT - 1n, 'the real payment');
  await b.settle(t);
  await b.outcome(t, 'Paid', 100n * UNIT, 2);
});
add('After the due date: the money still reaches the payee', async (b) => {
  const t = b.bill({ expiry: b.now - 86_400n });
  await b.pay(t, 100n * UNIT);
  b.reachedPayee(await b.settle(t), t, 100n * UNIT);
  await b.outcome(t, 'Paid', 100n * UNIT, 1);
});
add('The smallest bill there is: one base unit', async (b) => {
  const t = b.bill({ amount: 1n });
  await b.pay(t, 1n);
  b.reachedPayee(await b.settle(t), t, 1n);
  await b.outcome(t, 'Paid', 1n, 1);
});
add('Two bills with the same amount do not mix', async (b) => {
  const one = b.bill({ reference: 'Order 1' });
  const two = b.bill({ reference: 'Order 2' });
  b.check('two addresses', true, one.address !== two.address);
  await b.pay(two, 100n * UNIT, 'pay order 2');
  await b.settle(two);
  await b.settle(one, NOTHING, 'settle order 1');
  await b.outcome(one, 'None', 0n, 0);
  await b.outcome(two, 'Paid', 100n * UNIT, 1);
});

section('Refused: cheating with the terms');
const cheat = (title: string, change: (b: Bench, t: Bill) => Bill): void => add(title, async (b) => {
  const t = b.bill();
  await b.pay(t, 100n * UNIT);
  const other = change(b, t);
  b.check('another address', true, other.address !== t.address);
  await b.settle(other, NOTHING, 'settle with the changed terms');
  await b.balance('the money has not moved', t.address, 100n * UNIT);
  b.reachedPayee(await b.settle(t, 'done', 'settle with the real terms'), t, 100n * UNIT);
  await b.outcome(t, 'Paid', 100n * UNIT, 1);
});
cheat('Another payee', (b, t) => b.altered(t, { payee: b.w.stranger.address }));
cheat('A smaller amount', (b, t) => b.altered(t, { amount: UNIT }));
cheat('One cent more', (b, t) => b.altered(t, { amount: 100n * UNIT + UNIT / 100n }));
cheat('Another due date', (b, t) => b.altered(t, { expiry: BigInt(t.expiry) + 1n }));
cheat('Another reference', (b, t) => b.altered(t, { reference: 'Another order' }));
cheat('Another token', (b, t) => b.altered(t, { token: b.at('OtherToken') }));

section('Refused: calls that make no sense');
add('Settle a bill that nobody has paid', async (b) => {
  const t = b.bill();
  await b.settle(t, NOTHING);
  await b.outcome(t, 'None', 0n, 0);
});
add('Settle twice', async (b) => {
  const t = b.bill();
  await b.pay(t, 100n * UNIT);
  await b.settle(t);
  await b.settle(t, NOTHING, 'settle again');
  await b.outcome(t, 'Paid', 100n * UNIT, 1);
});
const invalid = (title: string, make: (b: Bench) => Bill): void => add(title, async (b) => { await b.settle(make(b), 'InvalidTerms'); });
invalid('An amount of zero', (b) => b.bill({ amount: 0n }));
invalid('No payee', (b) => b.bill({ payee: zeroAddress }));
invalid('The factory as payee', (b) => b.bill({ payee: FACTORY }));
invalid('The vault code as payee', (b) => b.bill({ payee: VAULT }));
invalid('The token as payee', (b) => b.bill({ payee: b.at('TestToken') }));
add('Take the money out of an address directly, past the factory', async (b) => {
  const t = b.bill();
  await b.pay(t, 40n * UNIT, 'pay 40');
  await b.settle(t);
  await b.pay(t, 60n * UNIT, 'pay 60');
  const sweep = call(artifactOfVault, 'sweep', [t.token, b.w.stranger.address, 60n * UNIT]);
  await b.send('a stranger calls sweep', 'stranger', { to: t.address, data: sweep }, 'OnlyFactory');
  await b.balance('the money has not moved', t.address, 60n * UNIT);
  await b.settle(t);
  await b.outcome(t, 'Paid', 100n * UNIT, 2);
});
add('Send BNB to the vault code itself', async (b) => {
  await b.send('send BNB', 'payer', { to: VAULT, value: BNB }, 'NotAnInvoiceAddress');
});
const artifactOfVault = parseAbi(['function sweep(address asset, address to, uint256 amount)']);

section('Bills in BNB');
add('Paid in BNB, settled by a stranger', async (b) => {
  const t = b.bill({ token: NATIVE, amount: BNB });
  const before = await b.chain.main.getBalance({ address: t.payee });
  await b.pay(t, BNB);
  await b.settle(t);
  await b.balance('the payee has it', t.payee, before + BNB, NATIVE);
  await b.outcome(t, 'Paid', BNB, 1);
});
add('Topped up after the first settle', async (b) => {
  const t = b.bill({ token: NATIVE, amount: 2n * BNB });
  await b.pay(t, BNB, 'pay half');
  await b.settle(t);
  await b.outcome(t, 'Partial', BNB, 1);
  await b.pay(t, BNB, 'pay the other half');
  await b.settle(t);
  await b.outcome(t, 'Paid', 2n * BNB, 2);
});
add('A payee that refuses BNB: refused as a whole, nothing is recorded as paid', async (b) => {
  const t = b.bill({ token: NATIVE, amount: BNB, payee: await b.deploy('RejectingPayee') });
  await b.pay(t, BNB);
  await b.settle(t, 'NativeTransferFailed');
  await b.balance('the BNB has not moved', t.address, BNB, NATIVE);
  await b.outcome(t, 'None', 0n, 0);
});

section('The wrong money at an address');
add('Another token arrives before the payment: it goes to the payee, the bill stays open', async (b) => {
  const t = b.bill();
  await b.pay(t, 5n * UNIT, 'another token arrives', b.at('OtherToken'));
  b.reachedPayee(await b.recover(t, b.at('OtherToken')), t, 5n * UNIT, 'reached the payee', b.at('OtherToken'));
  await b.outcome(t, 'None', 0n, 0);
  await b.pay(t, 100n * UNIT);
  await b.settle(t);
  await b.outcome(t, 'Paid', 100n * UNIT, 1);
});
add('BNB arrives at a bill in tokens: it goes to the payee', async (b) => {
  const t = b.bill();
  const before = await b.chain.main.getBalance({ address: t.payee });
  await b.send('BNB arrives', 'payer', { to: t.address, value: BNB });
  await b.recover(t, NATIVE);
  await b.balance('the payee has it', t.payee, before + BNB, NATIVE);
  await b.outcome(t, 'None', 0n, 0);
});
add('A token arrives at a bill in BNB: it goes to the payee', async (b) => {
  const t = b.bill({ token: NATIVE, amount: BNB });
  await b.pay(t, 5n * UNIT, 'a token arrives', b.at('TestToken'));
  b.reachedPayee(await b.recover(t, b.at('TestToken')), t, 5n * UNIT, 'reached the payee', b.at('TestToken'));
  await b.outcome(t, 'None', 0n, 0);
});
add('Recover cannot be used to get round settle', async (b) => {
  const t = b.bill();
  await b.pay(t, 100n * UNIT);
  await b.recover(t, t.token, 'NotRecoverable');
  await b.settle(t);
  await b.outcome(t, 'Paid', 100n * UNIT, 1);
});
add('Recover with nothing there', async (b) => { await b.recover(b.bill(), b.at('OtherToken'), NOTHING); });

section('Tokens that misbehave');
const hostile = (title: string, name: string, expected: string, args: unknown[] = [], mint = false): void => add(title, async (b) => {
  const t = b.bill({ token: await b.deploy(name, args) });
  if (mint) await b.mint(t, 100n * UNIT);
  await b.settle(t, expected);
  await b.outcome(t, 'None', 0n, 0);
});
hostile('Reports more than it has', 'OverReportingToken', 'ERC20InsufficientBalance', [], true);
hostile('Says "no" to the transfer without stopping', 'FalseReturningToken', 'SafeERC20FailedOperation', [], true);
hostile('Will not tell a balance', 'RevertingBalanceToken', NOTHING);
hostile('Answers too short', 'ShortAnswerToken', NOTHING);
hostile('Burns all the gas', 'GasBurnToken', 'refused without a reason');
hostile('Stops with a long useless answer', 'RevertBombToken', 'refused with 4096 bytes of no meaning', [4096n]);
add('Takes 1% of every transfer: the record holds what left the address', async (b) => {
  const t = b.bill({ token: await b.deploy('FeeToken') });
  await b.mint(t, 100n * UNIT);
  b.reachedPayee(await b.settle(t), t, 99n * UNIT, 'reached the payee after the fee of the token');
  await b.outcome(t, 'Paid', 100n * UNIT, 1);
});
for (const [title, name] of [['Gives no answer to a transfer that worked, as old tokens do', 'NoReturnToken'], ['Answers a balance with extra data', 'LongAnswerToken']] as const) {
  add(title, async (b) => {
    const t = b.bill({ token: await b.deploy(name) });
    await b.mint(t, 100n * UNIT);
    await b.settle(t);
    await b.outcome(t, 'Paid', 100n * UNIT, 1);
  });
}
const GUARD = '0x3ee5aeb5'; // ReentrancyGuardReentrantCall()
const reenter = (title: string, contract: 'ReentrantToken' | 'ReentrantPayee'): void => add(title, async (b) => {
  const evil = await b.deploy(contract);
  const native = contract === 'ReentrantPayee';
  const t = native ? b.bill({ token: NATIVE, payee: evil, amount: BNB }) : b.bill({ token: evil });
  const victim = b.bill({ reference: 'A bill of somebody else' });
  await b.pay(victim, 100n * UNIT, 'somebody else pays their bill');
  const plan = (what: string, data: Hex) => b.send(what, 'payer', { to: evil, data: call(artifact(contract).abi, 'plan', [FACTORY, data]) });
  await plan('plan: settle the same bill again', call(FACTORY_ABI, 'settle', [onChain(t)]));
  await plan('plan: settle the bill of somebody else', call(FACTORY_ABI, 'settle', [onChain(victim)]));
  if (native) await b.pay(t, BNB); else await b.mint(t, 100n * UNIT);
  await b.settle(t);
  await retry(() => b.read(evil, contract, 'ran'), (v) => v === true);
  for (const i of [0, 1]) {
    b.check(`call ${i + 1} from inside got through`, false, await b.read(evil, contract, 'succeeded', [BigInt(i)]));
    b.check(`call ${i + 1} was stopped by the guard`, GUARD, await b.read(evil, contract, 'errorSelector', [BigInt(i)]));
  }
  await b.outcome(t, 'Paid', native ? BNB : 100n * UNIT, 1);
  await b.outcome(victim, 'None', 0n, 0);
  await b.balance('the money of the other bill has not moved', victim.address, 100n * UNIT);
});
reenter('A token that calls back while it is moved', 'ReentrantToken');
reenter('A payee that calls back when it is paid', 'ReentrantPayee');

section('Many bills at once');
const MULTI = parseAbi(['struct Call3 { address target; bool allowFailure; bytes callData; }', 'struct Result { bool success; bytes returnData; }', 'function aggregate3(Call3[] calls) payable returns (Result[] returnData)']);
add('Twenty bills in one transaction, one of them unpaid: nineteen are settled', async (b) => {
  const bills = Array.from({ length: 20 }, (_, i) => b.bill({ amount: BigInt(i + 1) * UNIT, reference: `Batch ${i + 1}` }));
  const unpaid = 7;
  const token = b.at('TestToken');
  const mint = (t: Bill) => ({ target: token, allowFailure: false, callData: call(parseAbi(['function mint(address to, uint256 amount)']), 'mint', [t.address, BigInt(t.amount)]) });
  await b.send('nineteen payments', 'payer', { to: MULTICALL3, gas: 3_000_000n, data: call(MULTI, 'aggregate3', [bills.filter((_, i) => i !== unpaid).map(mint)]) });
  const r = await b.send('settle all twenty', 'stranger', { to: MULTICALL3, gas: 6_000_000n, data: call(MULTI, 'aggregate3', [bills.map((t) => ({ target: FACTORY, allowFailure: true, callData: call(FACTORY_ABI, 'settle', [onChain(t)]) }))]) });
  b.check('bills settled', 19, parseEventLogs({ abi: FACTORY_ABI, eventName: 'InvoiceSettled', logs: r.logs }).length);
  for (const [i, t] of bills.entries()) await (i === unpaid ? b.outcome(t, 'None', 0n, 0) : b.outcome(t, 'Paid', BigInt(t.amount), 1));
});

section('A contract that waits for the payment');
const SALE = artifact('LockedSale').abi;
const ITEM = artifact('OneItem').abi;
/** The payer sells: locks a new item behind a bill. */
async function openSale(b: Bench, t: { expiry?: bigint } = {}): Promise<{ bill: Bill; item: `0x${string}`; open: Hex }> {
  const item = await b.deploy('OneItem', [b.w.payer.address]);
  const bill = b.bill({ payee: b.w.payer.address, ...t });
  await b.send('allow the sale to take the item', 'payer', { to: item, data: call(ITEM, 'approve', [b.at('LockedSale'), 1n]) });
  const open = call(SALE, 'open', [item, 1n, b.w.stranger.address, BigInt(bill.amount), BigInt(bill.expiry), onChain(bill).refHash]);
  await b.send('lock the item', 'payer', { to: b.at('LockedSale'), data: open });
  return { bill, item, open };
}
const handOver = (b: Bench, t: Bill, expected = 'done', what = 'hand over') => b.send(what, 'stranger', { to: b.at('LockedSale'), data: call(SALE, 'handOver', [t.invoiceId]) }, expected);
const owner = async (b: Bench, item: `0x${string}`, who: `0x${string}`, what: string) => b.check(what, who, await retry(() => b.read(item, 'OneItem', 'ownerOf', [1n]), (v) => v === who));
add('No money, no item. Once it is paid, one transaction moves the money to the seller and the item to the buyer', async (b) => {
  const { bill, item } = await openSale(b);
  await handOver(b, bill, 'NotPaidYet', 'hand over before the payment');
  await b.pay(bill, 100n * UNIT - 1n, 'pay one base unit too little');
  await handOver(b, bill, 'NotPaidYet', 'hand over with one base unit missing');
  await b.pay(bill, 1n, 'pay the last base unit');
  await handOver(b, bill);
  await owner(b, item, b.w.stranger.address, 'the buyer owns the item');
  await b.outcome(bill, 'Paid', 100n * UNIT, 1);
  await handOver(b, bill, 'NotOpen', 'hand over a second time');
});
add('Somebody settled the bill before: the buyer still gets the item', async (b) => {
  const { bill, item } = await openSale(b);
  await b.pay(bill, 100n * UNIT);
  await b.settle(bill);
  await handOver(b, bill);
  await owner(b, item, b.w.stranger.address, 'the buyer owns the item');
});
add('The seller cannot take the item back early, nor use one payment for two sales', async (b) => {
  const { bill, item, open } = await openSale(b);
  await b.send('take back at once', 'payer', { to: b.at('LockedSale'), data: call(SALE, 'takeBack', [bill.invoiceId]) }, 'TooEarly');
  await b.send('open a second sale with the same bill', 'payer', { to: b.at('LockedSale'), data: open }, 'IdUsed');
  await b.pay(bill, 100n * UNIT);
  await handOver(b, bill);
  await owner(b, item, b.w.stranger.address, 'the buyer owns the item');
});

export const CASES: readonly Case[] = cases;
