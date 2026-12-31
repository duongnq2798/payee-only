// Every text the package can produce, against docs/SESSION.md section 10 and SPEC section 2.
import { readFileSync, readdirSync } from 'node:fs';
import { encodePayLink, type Terms } from '@zecpay/core';
import { describe, expect, test } from 'vitest';
import { LIMITS } from '../src/config.js';
import { readPayLink } from '../src/links.js';
import { BOOK, CREATE, DRAFT, RECEIPT, SETTLE } from '../src/payee/texts.js';
import { BRIDGE_SAYS, EARLIER_SENT, LINKED, LINK_REFUSED, OWN_WINDOW, REFUSALS, ROUTE_SAYS, TEXTS, UNCLEAR, UNSIGNED, aboveMarket, chainUnread, forAtLeast, type Words } from '../src/texts.js';
import { DEPLOYMENT, ORIGIN, TXID } from './pay/world.js';
import { terms } from './payee/world.js';

type Made = [where: string, text: string];
const make = (group: string, o: Record<string, unknown>, ...args: unknown[]): Made[] =>
  Object.entries(o).map(([k, t]) => {
    const v = typeof t === 'function' ? (t as (...a: unknown[]) => unknown)(...args) : t;
    return [`${group}.${k}`, typeof v === 'string' ? v : (v as { text: string }).text];
  });

/** Words about an open outcome, for everything that public data can have shown, with and without a transaction id of an earlier payment. */
const SEEN = { asking: ['asking', true], 'nothing yet': ['nothing-yet', true], unread: ['unread', true], something: ['something', true], 'something unreadable': ['something', false] } as const;
const says = (name: string, words: Words): Made[] =>
  typeof words === 'string'
    ? [[name, words]]
    : Object.entries(SEEN).flatMap(([k, [at, readable]]) => [false, true].map((earlier): Made => [`${name}, ${k}${earlier ? ', earlier' : ''}`, words({ seen: { at, readable }, earlier })]));
const OPEN: Made[] = [
  ...Object.entries(UNCLEAR).flatMap(([k, make]) => says(`UNCLEAR.${k}`, (make as (words: string, txid: string | null) => Words)('a detail', null))),
  ...says('UNCLEAR.error(id)', UNCLEAR.error('a detail', TXID)),
];

const link = (over: Partial<Terms> = {}): string => encodePayLink(ORIGIN, terms(over), DEPLOYMENT);
const blob = (json: unknown): string => `${ORIGIN}/pay#v1.${Buffer.from(typeof json === 'string' ? json : JSON.stringify(json)).toString('base64url')}`;
const inside = JSON.parse(Buffer.from(link().split('#v1.')[1] as string, 'base64url').toString()) as Record<string, unknown>;
/** Links as they arrive: cut by a chat program, of another kind, changed, made by another version. */
const BAD_LINKS: Array<[string, string]> = [
  ['cut by a chat program', link().slice(0, -30)],
  ['cut after a character', link().slice(0, -31)],
  ['without its end', `${ORIGIN}/pay`],
  ['a receipt link', `${link()}.t1x.${TXID}`],
  ['of a later version', link().replace('#v1.', '#v2.')],
  ['a small letter in the payee', blob({ ...inside, p: String(inside.p).toLowerCase() })],
  ['another chain', blob({ ...inside, c: 97 })],
  ['another token', blob({ ...inside, t: '0x1111111111111111111111111111111111111111' })],
  ['with a field more', blob({ ...inside, z: 1 })],
];

const PAYER: Made[] = [
  ...make('TEXTS', TEXTS, 'a detail', 'another').filter(([k]) => k !== 'TEXTS.QUOTE_REFUSED'),
  ['TEXTS.HISTORY_ACCEPT(false)', TEXTS.HISTORY_ACCEPT(false)],
  ['TEXTS.QUOTE_SIGNATURE(false)', TEXTS.QUOTE_SIGNATURE(false)],
  ['TEXTS.NOT_NOW(open)', TEXTS.NOT_NOW(false, false)],
  ['TEXTS.NOT_NOW(ended, nothing earlier)', TEXTS.NOT_NOW(true, false)],
  ['TEXTS.NOT_NOW(ended, earlier)', TEXTS.NOT_NOW(true, true)],
  ['TEXTS.OTHER_TAB(nothing earlier)', TEXTS.OTHER_TAB(false)],
  ['TEXTS.GIVE_UP_ROUTE_SEEN(false)', TEXTS.GIVE_UP_ROUTE_SEEN(false)],
  ...make('REFUSALS', REFUSALS, '1.03'),
  ['REFUSALS.too-small(null)', REFUSALS['too-small'](null)],
  ...make('ROUTE_SAYS', ROUTE_SAYS, 'a detail'),
  ['ROUTE_SAYS.something(false)', ROUTE_SAYS.something(false)],
  ...make('BRIDGE_SAYS', BRIDGE_SAYS, forAtLeast(114 * 60_000)),
  ['BRIDGE_SAYS.held(unclear)', BRIDGE_SAYS.held(forAtLeast(LIMITS.bridgeQuietMs), false)],
  ...make('EARLIER_SENT', EARLIER_SENT),
  ...make('OWN_WINDOW', OWN_WINDOW),
  ...OPEN,
  ['chainUnread', chainUnread('a detail')],
  ['UNSIGNED', UNSIGNED],
  ['aboveMarket', aboveMarket('0.055 ZEC', '0.05 ZEC', 10)],
  ['LINKED.sameAddress', LINKED.sameAddress],
  ['LINKED.shielding', LINKED.shielding],
];
const PAYEE: Made[] = [...make('DRAFT', DRAFT, 2), ...make('CREATE', CREATE, 'a detail'), ...make('BOOK', BOOK, 2), ...make('SETTLE', SETTLE, 'a detail'),
  ['RECEIPT.stopped', RECEIPT.stopped('a detail')], ['RECEIPT.simulatedTrust', RECEIPT.simulatedTrust(['source A', 'source B'])], ['RECEIPT.simulatedTrust(none)', RECEIPT.simulatedTrust([])], ['RECEIPT.simulatedNote', RECEIPT.simulatedNote]];
const LINKS: Made[] = [
  ...make('LINK_REFUSED', LINK_REFUSED),
  ...BAD_LINKS.map(([name, l]): Made => {
    const v = readPayLink(l, DEPLOYMENT, ORIGIN);
    if (v.at !== 'refused') throw new Error(`the link "${name}" was read`);
    return [`link: ${name} (${v.code})`, v.text];
  }),
];
const ALL = [...PAYER, ...PAYEE, ...LINKS];

const FORBIDDEN = /anonym|untrace|private payment|zero risk|production secure|guarante/i;
const broken = (list: Made[], bad: (text: string) => boolean): string[] => list.filter(([, t]) => bad(t)).map(([k, t]) => `${k}: ${t}`);

describe('T4 every text', () => {
  test('there are as many as expected', () => expect(ALL.length).toBeGreaterThan(110));
  test('no forbidden word', () => expect(broken(ALL, (t) => FORBIDDEN.test(t))).toEqual([]));
  test('no exclamation mark, no dash as punctuation, no "please"', () => expect(broken(ALL, (t) => /[!–—]| - |\bplease\b/i.test(t))).toEqual([]));
  test('no claim that the page does not know something', () => expect(broken(ALL, (t) => /(page|app|we) (does|do|can) ?not (know|see|learn)/i.test(t))).toEqual([]));
  test('M13 none about the bridge says that a payment is lost, or safe, or that it will arrive', () => {
    const bridge = PAYER.filter(([, t]) => /bridge/.test(t));
    expect(bridge.length).toBeGreaterThan(7);
    expect(broken(bridge, (t) => /\blost\b|\bsafe|will (arrive|go on|be credited)|do not worry/i.test(t))).toEqual([]);
  });
  test('T2 none about the bridge says more than a look can show: that it works, or that this payment cannot go on', () => {
    expect(broken(PAYER, (t) => /bridge/.test(t) && /(?<!whether the bridge that credits ZEC) is working|stands still|cannot go on/i.test(t))).toEqual([]);
  });
  test('T2 the length of a stand-still is rounded down and called a lower bound', () => {
    const minutes = [15, 15.9, 59.99, 60, 61, 119.99, 120, 181];
    expect(minutes.map((m) => forAtLeast(m * 60_000))).toEqual([
      'for at least 15 minutes', 'for at least 15 minutes', 'for at least 59 minutes', 'for at least 1 hour',
      'for at least 1 hour and 1 minute', 'for at least 1 hour and 59 minutes', 'for at least 2 hours', 'for at least 3 hours and 1 minute',
    ]);
  });
  test('M2 when something was seen, no words about an open outcome lead to a second payment', () => {
    const seen = OPEN.filter(([k]) => /something/.test(k));
    expect(seen.length).toBeGreaterThan(6);
    expect(broken(seen, (t) => /pay again/i.test(t.replace(/do not pay again/gi, '')) || /not asked again.*nothing is seen/is.test(t))).toEqual([]);
  });
  test('M7 nor do they, or the reason why Pay is off, when a payment given up before has a transaction id: that one is the payment after this', () => {
    const earlier = [...OPEN.filter(([k]) => /, earlier$/.test(k)), ...PAYER.filter(([k]) => /^TEXTS\.(NOT_NOW|OTHER_TAB)\(.*(?<!nothing )earlier\)$/.test(k))];
    expect(earlier.length).toBeGreaterThan(20);
    expect(broken(earlier, (t) => /pay again|finish the payment/i.test(t.replace(/do not pay again/gi, '')))).toEqual([]);
  });
  test('"then pay again" stands only where the payment can be given up: not while it cannot be found out whether it went out', () => {
    const cannot = OPEN.filter(([k]) => /, (asking|unread)/.test(k));
    expect(cannot.length).toBeGreaterThan(10);
    expect(broken(cannot, (t) => /pay again/i.test(t))).toEqual([]);
  });
  test('the wait before giving up is told without a number: the screen shows until when', () => expect(TEXTS.GIVE_UP_WAIT()).not.toMatch(/\d/));
  test('no placeholder left', () => expect(broken(ALL, (t) => /undefined|null|NaN|\$\{|\[object/.test(t))).toEqual([]));
  test('a claim of privacy stands in none of them', () => expect(broken(ALL, (t) => /private|privacy|hidden from|nobody can see/i.test(t))).toEqual([]));

  test('whole sentences: the texts of the payer', () => expect(broken(PAYER, (t) => !/^[A-Z].*\.$/s.test(t))).toEqual([]));
  test('at most four of them', () => expect(broken([...PAYER, ...LINKS], (t) => t.split(/\. /).length > 4)).toEqual([]));
  test('the details of an error end the text with one full stop', () => {
    for (const t of [CREATE.chainUnread, SETTLE.chainUnread, SETTLE.notSent].map((f) => f('rpc down.').text).concat(RECEIPT.stopped('rpc down'))) expect(t).toMatch(/ Details: rpc down\.$/);
  });
  test('an error text with a full stop of its own never makes two', () => {
    // As viem words the refusal of a question by a node.
    const why = 'Missing or invalid parameters.';
    expect(chainUnread(why)).toBe('It is not known yet whether this request can be paid: Missing or invalid parameters. Try again.');
    // BRIDGE_STILL is given a length of time by `forAtLeast`, and never an error text.
    const all = [...make('TEXTS', TEXTS, why).filter(([k]) => k !== 'TEXTS.BRIDGE_STILL'), ...make('REFUSALS', REFUSALS, why), ...make('ROUTE_SAYS', ROUTE_SAYS, why), ...make('CREATE', CREATE, why), ...make('SETTLE', SETTLE, why), ['RECEIPT.stopped', RECEIPT.stopped(why)] as Made];
    expect(all.filter(([, t]) => t.includes('invalid parameters')).length).toBeGreaterThan(8);
    expect(broken(all, (t) => /\.\s*\./.test(t))).toEqual([]);
  });
  test('whole sentences: the texts of the payee', () => expect(broken(PAYEE, (t) => !/^[A-Z\d].*\.$/s.test(t))).toEqual([]));
  test('whole sentences in plain words: why a link is refused', () => {
    expect(broken(LINKS, (t) => !/^[A-Z].*\.$/s.test(t) || /base64|JSON|UTF-8|EIP-55|chainId|canonical|fragment|uint/i.test(t))).toEqual([]);
  });

  test('no string literal of the source says a forbidden word', () => {
    const src = new URL('../src/', import.meta.url);
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.ts'));
    const hits = files.flatMap((f) => {
      const code = readFileSync(new URL(f.replaceAll('\\', '/'), src), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
      return (code.match(/'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g) ?? []).filter((s) => FORBIDDEN.test(s) || /\bplease\b/i.test(s)).map((s) => `${f}: ${s}`);
    });
    expect(files.length).toBeGreaterThan(30);
    expect(hits).toEqual([]);
  });
});

describe('T1 a link is written by a stranger', () => {
  test('T1 the reason why it is refused carries no character that turns the text around or hides', () => {
    const v = readPayLink(`${ORIGIN}/pay#v\u202E\u200B9.abc`, DEPLOYMENT, ORIGIN);
    expect(v.at).toBe('refused');
    expect(v.at === 'refused' && v.text).not.toMatch(/[\u202E\u200B]/);
  });
});
