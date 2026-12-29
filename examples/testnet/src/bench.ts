// What a case works with: it makes bills, sends transactions, and writes down what it expected and what the chain answered.
import { FACTORY_DEPLOY_SALT, invoiceAddress, invoiceId, refHash, type Terms } from '@zecpay/core';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { keccak256, parseEventLogs, toBytes, zeroAddress, type Address, type Hex, type TransactionReceipt } from 'viem';
import type { PrivateKeyAccount } from 'viem/accounts';
import { artifact, call, CHAIN_ID, FACTORY, FACTORY_ABI, retry, TOKEN_ABI, VAULT, type Call, type Chain } from './chain.ts';
import type { Role, Wallets } from './wallet.ts';

export const STATUS = ['None', 'Partial', 'Paid', 'Overpaid'] as const;
export type Status = (typeof STATUS)[number];
/** A bill as it is kept in the record: with these words anybody computes the id and the address again. */
export interface Bill { token: Address; payee: Address; amount: string; expiry: string; reference: string; salt: Hex; invoiceId: Hex; address: Address }
export interface Step { what: string; by: Role; tx: Hex; block: string; gasUsed: string; expected: string; got: string; ok: boolean }
export interface Check { what: string; expected: string; got: string; ok: boolean }
export interface Outcome { bill: number; status: Status; totalPaid: string; settlements: string }
export interface CaseRecord { id: string; group: string; title: string; ok: boolean; bills: Bill[]; steps: Step[]; checks: Check[]; outcomes: Outcome[] }
export interface Volume { seed: string; bills: (Bill & { paid: string; status: Status; payTx: Hex; settleTx: Hex; ok: boolean })[] }
export interface RunRecord {
  chainId: number; network: string; startedAt: string; finishedAt: string | null; factory: Address; vaultImplementation: Address;
  wallets: Record<Role, Address>; contracts: Record<string, { address: Address; tx: Hex | null }>; cases: CaseRecord[]; volume: Volume | null;
}

export class Store {
  readonly record: RunRecord;
  constructor(readonly file: string, fresh: () => RunRecord) {
    this.record = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as RunRecord) : fresh();
  }
  save(): void {
    writeFileSync(`${this.file}.part`, `${JSON.stringify(this.record, null, 2)}\n`);
    renameSync(`${this.file}.part`, this.file);
  }
}

export const onChain = (t: Bill) => ({ token: t.token, payee: t.payee, amount: BigInt(t.amount), expiry: BigInt(t.expiry), refHash: refHash(t) });

export function makeBill(t: { token: Address; payee: Address; amount: bigint; expiry: bigint; reference: string; salt: Hex }): Bill {
  const terms: Terms = { chainId: CHAIN_ID, ...t };
  return { ...t, amount: String(t.amount), expiry: String(t.expiry), invoiceId: invoiceId(terms, FACTORY), address: invoiceAddress(terms, { factory: FACTORY, vaultImplementation: VAULT }) };
}

export const UNIT = 10n ** 18n;
export const NATIVE = zeroAddress;

export class Bench {
  readonly rec: CaseRecord;
  readonly #salt: string;
  #n = 0;
  constructor(readonly chain: Chain, readonly w: Wallets, readonly contracts: RunRecord['contracts'], id: string, group: string, title: string, readonly now: bigint) {
    this.rec = { id, group, title, ok: false, bills: [], steps: [], checks: [], outcomes: [] };
    this.#salt = `${id}/${Date.now()}`;
  }

  at(name: string): Address {
    const c = this.contracts[name];
    if (!c) throw new Error(`no contract ${name}`);
    return c.address;
  }

  bill(o: { token?: Address; amount?: bigint; payee?: Address; expiry?: bigint; reference?: string } = {}): Bill {
    this.#n += 1;
    const b = makeBill({
      token: o.token ?? this.at('TestToken'), payee: o.payee ?? this.w.payee.address, amount: o.amount ?? 100n * UNIT, expiry: o.expiry ?? this.now + 7n * 86_400n,
      reference: o.reference ?? `Testnet case ${this.rec.id}`, salt: keccak256(toBytes(`${this.#salt}/${this.#n}`)),
    });
    this.rec.bills.push(b);
    return b;
  }

  /** The same bill with something changed: other terms, so another id and another address. */
  altered(b: Bill, change: Partial<{ token: Address; payee: Address; amount: bigint; expiry: bigint; reference: string }>): Bill {
    const other = makeBill({ token: b.token, payee: b.payee, amount: BigInt(b.amount), expiry: BigInt(b.expiry), reference: b.reference, salt: b.salt, ...change });
    this.rec.bills.push(other);
    return other;
  }

  async send(what: string, by: Role, c: Call, expected = 'done'): Promise<TransactionReceipt> {
    const { hash, receipt, got } = await this.chain.send(this.w[by], c, expected);
    this.rec.steps.push({ what, by, tx: hash, block: String(receipt.blockNumber), gasUsed: String(receipt.gasUsed), expected, got, ok: got === expected });
    return receipt;
  }

  pay(b: Bill, amount: bigint, what = 'pay', token: Address = b.token): Promise<TransactionReceipt> {
    return token === NATIVE
      ? this.send(what, 'payer', { to: b.address, value: amount })
      : this.send(what, 'payer', { to: token, data: call(TOKEN_ABI, 'transfer', [b.address, amount]) });
  }

  /** Tokens that are not honest are minted straight to the address: their own `transfer` is what the case is about. */
  mint(b: Bill, amount: bigint, what = 'the token arrives', token: Address = b.token): Promise<TransactionReceipt> {
    return this.send(what, 'payer', { to: token, data: call(TOKEN_ABI, 'mint', [b.address, amount]) });
  }

  settle(b: Bill, expected = 'done', what = 'settle', by: Role = 'stranger'): Promise<TransactionReceipt> {
    return this.send(what, by, { to: FACTORY, data: call(FACTORY_ABI, 'settle', [onChain(b)]) }, expected);
  }

  recover(b: Bill, asset: Address, expected = 'done', what = 'recover'): Promise<TransactionReceipt> {
    return this.send(what, 'stranger', { to: FACTORY, data: call(FACTORY_ABI, 'recover', [onChain(b), asset]) }, expected);
  }

  check(what: string, expected: unknown, got: unknown): void {
    this.rec.checks.push({ what, expected: String(expected), got: String(got), ok: String(expected) === String(got) });
  }

  /** What the token's own events say went from the bill's address to the payee in this transaction. */
  reachedPayee(r: TransactionReceipt, b: Bill, amount: bigint, what = 'reached the payee', token: Address = b.token): void {
    const got = parseEventLogs({ abi: TOKEN_ABI, eventName: 'Transfer', logs: r.logs })
      .filter((l) => same(l.address, token) && same(l.args.from, b.address) && same(l.args.to, b.payee)).reduce((n, l) => n + l.args.value, 0n);
    this.check(what, amount, got);
  }

  /** The record in the contract: this answer stays on the chain for good. */
  async outcome(b: Bill, status: Status, totalPaid: bigint, settlements: number): Promise<void> {
    const want = `${totalPaid} in ${settlements}`;
    const got = await retry(async () => {
      const [total, , , n] = await this.chain.main.readContract({ address: FACTORY, abi: FACTORY_ABI, functionName: 'invoices', args: [b.invoiceId] });
      return `${total} in ${n}`;
    }, (v) => v === want);
    this.check(`the record says ${status.toLowerCase()}`, want, got);
    this.rec.outcomes.push({ bill: this.rec.bills.indexOf(b), status, totalPaid: String(totalPaid), settlements: String(settlements) });
  }

  async balance(what: string, who: Address, expected: bigint, token: Address = this.at('TestToken')): Promise<void> {
    const got = await retry(() => (token === NATIVE ? this.chain.main.getBalance({ address: who }) : this.chain.main.readContract({ address: token, abi: TOKEN_ABI, functionName: 'balanceOf', args: [who] })), (v) => v === expected);
    this.check(what, expected, got);
  }

  /** The address computed here, without the chain, equals the one that the contract computes. */
  async sameAddress(b: Bill): Promise<void> {
    this.check('our code and the contract compute the same address', await this.chain.main.readContract({ address: FACTORY, abi: FACTORY_ABI, functionName: 'vaultOf', args: [onChain(b)] }), b.address);
  }

  async deploy(name: string, args: unknown[] = []): Promise<Address> {
    const { address, hash } = await this.chain.deploy(this.w.payer, name, args);
    this.contracts[`${this.rec.id}/${name}`] = { address, tx: hash };
    return address;
  }

  read(address: Address, name: string, functionName: string, args: unknown[] = []): Promise<unknown> {
    return this.chain.main.readContract({ address, abi: artifact(name).abi, functionName, args });
  }
}

export const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
export const factoryInit = (): Hex => `${FACTORY_DEPLOY_SALT}${artifact('InvoiceFactory').bytecode.object.slice(2)}` as Hex;
export type Actor = PrivateKeyAccount;
