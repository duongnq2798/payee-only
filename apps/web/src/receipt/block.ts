// The block of the Zcash transaction, checked in this browser (docs/SPEC.md section 7, "Block proof"). It comes after the
// verdict and never changes it: without an answer the receipt says "not checked here".
import type { Ports, ReceiptSnapshot } from '@payeeonly/session';
import type { BlockProof, NamedBlockHash } from '@zecpay/core/zcash-block';
import { useEffect, useState } from 'react';
import type { WorldValue } from '../ground/world.tsx';

/** What each Zcash source said about the block of a transaction: by its id, then by the name of the source. */
export type Heard = Map<string, Map<string, { label: string; height: number; hash: string | null }>>;

/** The same world, whose Zcash sources are overheard: the session keeps no hash of a block. */
export function overheard(world: WorldValue, heard: Heard): WorldValue {
  const zcash = world.ports.zcash.map((z): Ports['zcash'][number] => ({
    ...z,
    async getTx(txid) {
      const tx = await z.getTx(txid);
      if (tx && tx.height !== null) heard.set(txid, new Map(heard.get(txid)).set(z.name, { label: z.label ?? z.name, height: tx.height, hash: tx.blockHash ?? null }));
      return tx;
    },
  }));
  return { ...world, ports: { ...world.ports, zcash } };
}

/** `proveMined` of the library, in a file of its own that is loaded only when a block is looked at. The entry of the real page hands it in. */
export type LoadProof = () => Promise<Prove>;
type Prove = (args: { txid: string; height: number; named: NamedBlockHash[]; fetch: typeof fetch }) => Promise<BlockProof>;
/** A block has up to 2 MB. */
const WITHIN_MS = 30_000;
const askedFor: typeof fetch = (input, init) => fetch(input, { ...init, signal: AbortSignal.timeout(WITHIN_MS) });

/** `asked`: under way. Any trouble on the way, that of loading the code too, is `unread`. */
export type BlockView = { at: 'asked' } | { at: 'unread' } | { at: 'refused' } | { at: 'proven'; height: number; sameHash: string[]; otherHash: string[] };

/** `source`: the one that the first Zcash check went by. It gives the height; the others can name the hash. */
export async function blockOf(txid: string, source: string, heard: Heard, load: LoadProof): Promise<BlockView> {
  const said = heard.get(txid);
  const height = said?.get(source)?.height;
  if (said === undefined || height === undefined) return { at: 'unread' };
  try {
    const named = [...said.values()].flatMap((s) => (s.height === height && s.hash !== null ? [{ source: s.label, hash: s.hash }] : []));
    const proof = await (await load())({ txid, height, named, fetch: askedFor });
    return proof.state === 'proven' ? { at: 'proven', height, sameHash: proof.sameHash, otherHash: proof.otherHash } : { at: proof.state };
  } catch {
    return { at: 'unread' };
  }
}

/** At the beginning of a sentence: the library writes one of the names with a small letter. */
const listed = (names: readonly string[]): string => names.join(' and ').replace(/^./, (c) => c.toUpperCase());
/** What this browser computed about the block, in words. It claims one block, and no chain. */
export function blockWords(block: BlockView): string {
  if (block.at === 'asked') return 'The block of the transaction is being checked in this browser.';
  if (block.at === 'unread') return 'The block of the transaction: not checked here.';
  if (block.at === 'refused') return 'The block that Blockchair gave does not show this transaction. The verdict does not rest on that.';
  const { height, sameHash, otherHash } = block;
  const by = otherHash.length > 0 ? `${listed(otherHash)} ${otherHash.length > 1 ? 'name' : 'names'} another hash for it.` : sameHash.length > 0 ? `${listed(sameHash)} ${sameHash.length > 1 ? 'name' : 'names'} the same hash for it.` : '';
  return `One block, checked in this browser: block ${height} holds this transaction. Its merkle root, its proof of work and its Equihash solution are right. ${by}`.trim();
}

/** The source that the first Zcash check went by, once that check has passed. */
const sourceOf = ({ check }: ReceiptSnapshot): string | null =>
  check.at !== 'done' ? null : (check.result.checks.find((c) => c.id === 'zcash-a' && c.status === 'pass')?.source ?? null);

/** Null while there is nothing to say about a block, and for ever without `load`: the simulation has no blocks of Zcash. */
export function useBlock(receipt: ReceiptSnapshot | null, heard: Heard, load?: LoadProof): BlockView | null {
  const [known, setKnown] = useState<{ id: string; view: BlockView } | null>(null);
  const id = receipt?.link.at === 'ok' ? receipt.link.zcashTxid : null;
  const source = load && receipt ? sourceOf(receipt) : null;
  useEffect(() => {
    // Once for each check that somebody pressed, and no more after the block was proven.
    if (!load || id === null || source === null || (known?.id === id && known.view.at === 'proven')) return;
    let here = true;
    setKnown({ id, view: { at: 'asked' } });
    void blockOf(id, source, heard, load).then((view) => here && setKnown({ id, view }));
    return () => {
      here = false;
    };
  }, [id, source]);
  return source !== null && known?.id === id ? known.view : null;
}
