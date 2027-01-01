import { CHECK_TITLES, type Asked, type CheckWords, type ReceiptSnapshot } from '@payeeonly/session';
import type { ReactNode } from 'react';
import { copyText } from '../ground/copy.ts';
import { shortHex } from '../ground/format.ts';
import { Address } from '../kit/address.tsx';
import { Checks, type Check } from '../kit/checks.tsx';
import { Folded } from '../kit/folded.tsx';
import { Holding } from '../kit/holding.tsx';
import { Machine } from '../kit/machine.tsx';
import type { MarkState } from '../kit/mark.tsx';
import { Row } from '../kit/sheet.tsx';
import { CHECK_GATES } from '../path/model.ts';

type Id = CheckWords['id'];
interface Known {
  address: string;
  name: string;
}

const HEADS = { expected: 'Expected', found: 'Found', computed: 'Computed here', source: 'Source' };
const RESULTS: Record<CheckWords['status'], [MarkState, string]> = {
  pass: ['done', 'Pass'],
  fail: ['refused', 'Failed'],
  pending: ['waiting', 'Waiting'],
  unavailable: ['unknown', 'Could not check'],
};
/** How much room each check needs under its title when it passes, in letters of `blank`: what is expected, and what is found. */
const LENGTHS: Record<Id, [expected: number, found: number]> = {
  terms: [54, 42],
  route: [84, 60],
  'zcash-a': [78, 58],
  'zcash-b': [54, 8],
  'bnb-transfer': [35, 44],
  settlement: [54, 44],
};

/** "0.8 s" */
export const took = (ms: number): string => (ms < 100 ? 'under 0.1\u00a0s' : `${(ms / 1000).toFixed(1)}\u00a0s`);

/** A sentence as the session wrote it. An address that stands in it shortened can be seen whole. */
function withAddresses(text: string, known: readonly Known[]): ReactNode {
  const found = known.find(({ address }) => text.includes(shortHex(address)));
  // Any other shortened address stays on one line, where a line may break after the dots.
  if (!found) return text.split(/(0x\w+…\w+)/).map((part, i) => (i % 2 === 1 ? <span key={i} className="whitespace-nowrap">{part}</span> : part));
  const short = shortHex(found.address);
  const at = text.indexOf(short);
  const rest = text.slice(at + short.length);
  // A comma or a full stop stays with the address: beside a button a line may break before it.
  const [mark = ''] = /^[.,]*/.exec(rest) ?? [];
  return (
    <>
      {text.slice(0, at)}
      <span className="whitespace-nowrap [&_.slip]:whitespace-normal">
        <Address address={found.address} name={found.name} copy={copyText} />
        {mark}
      </span>
      {withAddresses(rest.slice(mark.length), known)}
    </>
  );
}

/** Names in one line. The first begins it, and the simulation writes its own small. The chain is named once for its nodes. */
const CHAIN = 'BNB Chain, ';
const named = (source: string, i: number): string => (i > 0 && source.startsWith(CHAIN) ? source.slice(CHAIN.length) : source.charAt(0).toUpperCase() + source.slice(1));

/** Words of a length and of no meaning, short and long ones as in a sentence, for the place of a text that is not there yet. */
const blank = (length: number): string => 'retina on a train in rain '.repeat(Math.ceil(length / 26)).slice(0, length).trim();
const held = (length: number): ReactNode => <Holding name="Being checked" like={blank(length)} />;
/** The place of a time, while an answer is waited for. */
const NO_TIME = '\u00a0'.repeat(14);

/** The place of the names before anybody was asked: two nodes take two lines on a phone. Spaces that do not break, about as wide as the letters. */
const roomOf = (names: string): string => names.replace(/\S/g, '\u00a0\u00a0');
const ROOM: Partial<Record<Id, string>> = { 'bnb-transfer': roomOf('BNB Chain, bnbchain.orgtime pocket.networktime'), settlement: roomOf('BNB Chain, bnbchain.orgtime pocket.networktime') };

/** While they run. An answer is no result yet: the row says that it is there, and how long it took. */
function runningOf(id: Id, asked: readonly Asked[]): Check {
  const mine = asked.filter((a) => a.checks.includes(id));
  const [mark, word]: [MarkState, string] =
    mine.length === 0 ? ['waiting', 'Waiting']
    : mine.some((a) => a.at === 'asked') ? ['now', 'Checking']
    : mine.some((a) => a.at === 'answered') ? ['waiting', 'Answered']
    : ['unknown', 'No answer'];
  // The first check asks nobody.
  const sources = id === 'terms' ? [{ text: 'This device' }] : mine.map((a, i) => ({ text: named(a.source, i), took: a.ms === null ? NO_TIME : took(a.ms) }));
  const room = ROOM[id];
  if (mine.length === 0 && room !== undefined) sources.push({ text: room, took: '' });
  const [expected, found] = LENGTHS[id];
  return { mark, word, what: CHECK_TITLES[id], expected: held(expected), found: held(found), sources };
}

/** Where a source hands over the bytes of the transaction, this browser takes nobody's word for what it pays. */
const FROM_BYTES = 'The id of the transaction, from its bytes. What it pays, and that it has no transparent input, follow from the id.';

function resultOf({ status, title, expected, found, sources }: CheckWords, known: readonly Known[], computed: readonly string[]): Check {
  const [mark, word] = RESULTS[status];
  return {
    mark,
    word,
    what: title,
    expected: withAddresses(expected, known),
    found: withAddresses(found, known),
    computed,
    sources: sources.map((s, i) => ({ text: named(s.name, i), ...(s.url !== null && { href: s.url }), ...(s.ms !== null && { took: took(s.ms) }) })),
  };
}

/** In the order in which the money comes through the gates of the picture (src/path): the picture and the rows say the same. */
const inOrder = <T extends { id: Id }>(checks: readonly T[]): T[] => CHECK_GATES.flatMap((id) => checks.filter((c) => c.id === id));

/** The six rows, whatever the check has come to. `null`: there is no snapshot yet, as in the static HTML. `block`: what this browser found out about the block of the Zcash transaction. */
export function checksOf(receipt: ReceiptSnapshot | null, block: string | null = null): Check[] {
  const check = receipt?.check;
  if (check?.at === 'done') {
    const known = receipt?.link.at === 'ok' ? [{ address: receipt.link.invoiceAddress, name: 'Address of this request' }, { address: receipt.link.terms.payee, name: "The payee's wallet" }] : [];
    const { checks, trust } = check.result;
    const computedFor = (id: Id): string[] => {
      const isRead = trust.idRecomputedBy.includes(checks.find((c) => c.id === id)?.source ?? '');
      return [...(isRead && (id === 'zcash-a' || id === 'zcash-b') ? [FROM_BYTES] : []), ...(id === 'zcash-a' && block !== null ? [block] : [])];
    };
    return inOrder(check.words.checks).map((c) => resultOf(c, known, computedFor(c.id)));
  }
  if (check?.at === 'failed') return CHECK_GATES.map((id) => ({ mark: 'unknown', word: 'Could not check', what: CHECK_TITLES[id], sources: [] }));
  return CHECK_GATES.map((id) => runningOf(id, check?.at === 'running' ? check.asked : []));
}

const Exact = ({ checks }: { checks: readonly CheckWords[] }) => (
  <ol className="grid gap-4 pb-2 text-small">
    {inOrder(checks).map((c) => (
      <li key={c.id}>
        <p className="font-medium">{c.title}</p>
        <Machine>{`Expected: ${c.exact.expected}`}</Machine>
        <Machine>{`Found: ${c.exact.actual}`}</Machine>
      </li>
    ))}
  </ol>
);

/** The state of each gate of the picture. `waiting`: this check has no result yet. */
export function gatesOf(receipt: ReceiptSnapshot | null): Record<Id, CheckWords['status'] | 'waiting'> {
  const check = receipt?.check;
  const status = (id: Id): CheckWords['status'] | 'waiting' =>
    check?.at === 'done' ? (check.words.checks.find((c) => c.id === id)?.status ?? 'waiting') : check?.at === 'failed' ? 'unavailable' : 'waiting';
  return Object.fromEntries(CHECK_GATES.map((id) => [id, status(id)])) as Record<Id, CheckWords['status'] | 'waiting'>;
}

/** The checks of a receipt as rows of its sheet, with whom the reader trusts under them, and folded the library's own words. */
export function SixChecks({ receipt, block = null }: { receipt: ReceiptSnapshot | null; block?: string | null }) {
  const check = receipt?.check;
  const done = check?.at === 'done' ? check : null;
  return (
    <>
      <Checks name="Six checks on public data" heads={HEADS} checks={checksOf(receipt, block)} />
      {check?.at !== 'failed' && (
        <Row>
          <p className="max-w-text text-small text-ink-2">{done ? done.result.trust.statement : <Holding name="Being checked" like={blank(receipt?.simulated ? 165 : 190)} />}</p>
          <div className="min-h-11">
            {done && (
              <Folded title="The exact words of the check">
                <Exact checks={done.words.checks} />
              </Folded>
            )}
          </div>
        </Row>
      )}
    </>
  );
}
