// Reads a finished sale back from BNB Chain and checks it against the terms of its receipt. Every check that does not
// hold throws: there is no evidence file with a failed check in it.
import { DEPLOYMENT, FACTORY, SALE, TOKEN_ID, deployItem, deploySale, itemAddress, saleAbi, type Call } from './chain.ts';
import { invoiceAddress, invoiceId, readDestinationTx, readSettlementHistory, readSettlementRecord, refHash, type Terms } from '@zecpay/core';
import { erc721Abi, isAddressEqual, parseEventLogs, type Address, type Hex, type PublicClient, type TransactionReceipt } from 'viem';

export class EvidenceError extends Error {}
function must(ok: boolean, what: string): asserts ok {
  if (!ok) throw new EvidenceError(what);
}
const same = (a: Address, b: Address): boolean => isAddressEqual(a, b);

export interface SaleEvidenceInput {
  terms: Terms;
  /** BNB Chain transactions that the route names as deliveries; in a rehearsal the simulated arrival. */
  arrivals: Hex[];
  openTx: Hex;
  handOverTx: Hex;
  deploySaleTx: Hex | null;
  deployItemTx: Hex | null;
}

export async function readSaleEvidence(client: PublicClient, a: SaleEvidenceInput) {
  const { terms } = a;
  const id = invoiceId(terms, FACTORY);
  const vault = invoiceAddress(terms, DEPLOYMENT);
  const receiptOf = async (hash: Hex, what: string): Promise<TransactionReceipt> => {
    const r = await client.getTransactionReceipt({ hash });
    must(r.transactionHash === hash, `the node answered with another receipt for ${what}`);
    must(r.status === 'success', `${what} reverted`);
    return r;
  };
  const shown = async (r: TransactionReceipt) => {
    const block = await client.getBlock({ blockNumber: r.blockNumber });
    must(block.hash === r.blockHash, 'a transaction is in a block that is no longer part of the chain');
    return { tx: r.transactionHash, from: r.from, block: r.blockNumber, time: new Date(Number(block.timestamp) * 1000).toISOString(), gasUsed: r.gasUsed };
  };
  const nftMoves = (r: TransactionReceipt, item: Address) =>
    parseEventLogs({ abi: erc721Abi, eventName: 'Transfer', logs: r.logs }).filter((l) => same(l.address, item) && l.args.tokenId === TOKEN_ID);

  // The contracts, with the code of this repository: the addresses follow from it.
  const [factory, token, final] = await Promise.all([
    client.readContract({ address: SALE, abi: saleAbi, functionName: 'factory' }),
    client.readContract({ address: SALE, abi: saleAbi, functionName: 'token' }),
    client.getBlock({ blockTag: 'finalized' }),
  ]);
  must(same(factory, FACTORY) && same(token, terms.token), 'the sale contract reads another factory or another token');

  // 1. The item was locked for exactly this request.
  const opened = await receiptOf(a.openTx, 'the opening');
  const [open, ...moreOpen] = parseEventLogs({ abi: saleAbi, eventName: 'SaleOpened', logs: opened.logs }).filter((l) => same(l.address, SALE) && l.args.invoiceId === id);
  must(open !== undefined && moreOpen.length === 0, 'the opening transaction did not open a sale for the request of this receipt');
  const { seller, recipient, item, tokenId, price, expiry } = open.args;
  must(same(seller, terms.payee) && price === terms.amount && expiry === terms.expiry && open.args.refHash === refHash(terms) && tokenId === TOKEN_ID, 'the sale was opened with other terms than the receipt');
  const collection = Array.from({ length: 9 }, (_, i) => i + 1).find((n) => same(itemAddress(seller, n), item));
  must(collection !== undefined, 'the item is not the example collection of this repository');
  must(nftMoves(opened, item).some((l) => same(l.args.from, seller) && same(l.args.to, SALE)), 'the opening did not move the item from the seller to the sale contract');

  // 2. The price arrived after that, at the address of the request.
  must(a.arrivals.length > 0, 'no transaction is named that brought the USDT');
  const arrivals = await Promise.all(a.arrivals.map(async (hash) => ({ hash, found: await readDestinationTx(client, { txHash: hash, token: terms.token, invoiceAddress: vault }) })));
  const paid = arrivals.flatMap(({ hash, found }) => (found.state === 'success' && found.amount > 0n ? [{ tx: hash, block: found.blockNumber, time: new Date(found.blockTime * 1000).toISOString(), amount: found.amount }] : []));
  must(paid.reduce((n, p) => n + p.amount, 0n) >= terms.amount, 'the named transactions did not bring the full price to the address of the request');
  must(paid.every((p) => p.block > opened.blockNumber), 'USDT arrived before the item was locked');

  // 3. The item was handed over because the record says so.
  const handed = await receiptOf(a.handOverTx, 'the handover');
  must(parseEventLogs({ abi: saleAbi, eventName: 'HandedOver', logs: handed.logs }).some((l) => same(l.address, SALE) && l.args.invoiceId === id && same(l.args.recipient, recipient)), 'the handover transaction did not hand over the item of this request');
  must(nftMoves(handed, item).some((l) => same(l.args.from, SALE) && same(l.args.to, recipient)), 'the handover did not move the item from the sale contract to the buyer');
  must(paid.every((p) => p.block <= handed.blockNumber), 'the handover is older than the payment');
  must(handed.blockNumber <= final.number, 'the block of the handover is not final yet; try again in a minute');

  const [sale, record] = await Promise.all([
    client.readContract({ address: SALE, abi: saleAbi, functionName: 'sales', args: [id] }),
    readSettlementRecord(client, { factory: FACTORY, terms }),
  ]);
  must(same(sale[0], seller) && sale[2] === false, 'the sale is not closed');
  must(record.totalPaid >= price, 'the record of the factory is below the price');
  const history = await readSettlementHistory(client, { factory: FACTORY, invoiceId: id, record, expect: { payee: terms.payee, token: terms.token, amountDue: terms.amount, expiry: terms.expiry, refHash: refHash(terms), vault } });
  must(history.status === 'complete', `the settlements of the request could not be read completely (${history.reason ?? 'no reason'})`);

  const deployed = async (hash: Hex | null, what: string, call: Call) => {
    if (hash === null) return null;
    const [r, tx] = await Promise.all([receiptOf(hash, what), client.getTransaction({ hash })]);
    must(tx.to !== null && same(tx.to, call.to) && tx.input === call.data, `the transaction named for ${what} is another one`);
    return shown(r);
  };
  return {
    contracts: { factory: FACTORY, vaultImplementation: DEPLOYMENT.vaultImplementation, sale: SALE, item, collection },
    request: { invoiceId: id, invoiceAddress: vault, payee: terms.payee, token: terms.token, amount: price, expiry: new Date(Number(expiry) * 1000).toISOString(), reference: terms.reference },
    parties: { seller, buyer: recipient },
    deployments: { sale: await deployed(a.deploySaleTx, 'the deployment of the sale', deploySale()), item: await deployed(a.deployItemTx, 'the deployment of the collection', deployItem(seller, collection)) },
    opened: await shown(opened),
    paid,
    settled: history.events.map((e) => ({ tx: e.txHash, block: e.blockNumber, amount: e.amountSwept, inTheHandover: e.txHash === handed.transactionHash })),
    handedOver: await shown(handed),
    record: { totalPaid: record.totalPaid, settlements: record.settlements },
  };
}
