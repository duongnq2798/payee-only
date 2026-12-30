import type { ReactNode } from 'react';
import { describe, expect, test } from 'vitest';
import { shortHex } from '../../src/ground/format.ts';
import { Action, Address, Amount, Band, Body, Button, Checks, Copy, Face, Field, Folded, Frame, Holding, Machine, Mark, Steps, TabPanel, Tabs, Terms, Tick } from '../../src/kit/index.ts';
import type { Check, MarkState, Step } from '../../src/kit/index.ts';
import { EMOJI, EXPIRES, MIXED, PAYEE, REFERENCE, REFUND, REQUEST, RIGHT_TO_LEFT, STACKED, WALL } from '../../src/kit/workshop/data.ts';
import { htmlOf, wordsIn, type Html } from './html.ts';

const never = (): never => {
  throw new Error('nothing is called while a page is rendered');
};
const HEADS = { expected: 'Expected', found: 'Found', source: 'Source' };

describe('Button', () => {
  test('busy: it cannot be pressed, says so, and holds both words so that its width stays', () => {
    const b = htmlOf(
      <Button busy busyWord="Asking the wallet" onPress={never}>
        Pay
      </Button>,
    );
    const { attributes } = b.one('button');
    expect([attributes.get('aria-disabled'), attributes.get('aria-busy')]).toEqual(['true', 'true']);
    expect(b.html).toContain('<span aria-hidden="true">Pay</span>');
    expect(b.html).toMatch(/<span><span class="mark-word">.*Asking the wallet/);
  });
  test('off: it can be reached, and its reason is read with it', () => {
    const b = htmlOf(<Button off="Accept the terms of use first.">Pay</Button>);
    const { attributes } = b.one('button');
    expect(attributes.has('disabled')).toBe(false);
    expect(attributes.get('aria-disabled')).toBe('true');
    expect(b.one('p', 'id', attributes.get('aria-describedby')).after).toBe('Accept the terms of use first.');
  });
  test('neither: no trace of both', () => expect(htmlOf(<Button off={null}>Pay</Button>).html).toBe('<button class="button" data-kind="ink" type="button">Pay</button>'));
  test('with an address it is a link, and another site learns nothing', () => {
    expect(htmlOf(<Button href="/new">New</Button>).one('a').attributes.get('href')).toBe('/new');
    const away = htmlOf(
      <Button href="https://example.com" away>
        Out
      </Button>,
    ).one('a').attributes;
    expect([away.get('target'), away.get('rel')]).toEqual(['_blank', 'noreferrer']);
  });
});

describe('Action', () => {
  test('keeps the line under the button, so that a note which comes later moves nothing', () => {
    const [without, noted] = [undefined, 'Not audited.'].map((note) => htmlOf(<Action {...(note && { note })}><Button>Pay</Button></Action>));
    expect(without?.tags.map((t) => t.name)).toEqual(noted?.tags.map((t) => t.name));
    expect(noted?.heard).toBe('PayNot audited.');
  });
  test('where nothing can be pressed a sentence says why, and the focus of the button before it can go there', () => {
    const { tags, words, one } = htmlOf(<Action note="Not audited.">Reading the link</Action>);
    expect(tags.some((t) => t.name === 'button')).toBe(false);
    expect(one('p', 'tabindex', '-1').after).toBe('Reading the link');
    expect(words).toBe('Reading the linkNot audited.');
  });
});

test('Body: the highest view gives it its height, and is neither read out nor reached', () => {
  const body = htmlOf(
    <Body view="steps" room={<Button>Pay from shielded ZEC</Button>}>
      The steps of the payment
    </Body>,
  );
  expect(body.words).toBe('Pay from shielded ZECThe steps of the payment');
  expect(body.heard).toBe('The steps of the payment');
  // What is shown can take the focus that would be lost with the view before it.
  expect(body.one('div', 'tabindex', '-1').after).toBe('The steps of the payment');
});

describe('Copy', () => {
  test('holds both words from the start, and the text only when it is asked for', () => {
    const c = htmlOf(
      <Copy text="https://payeeonly.example/pay#secret" copy={never}>
        Copy the link
      </Copy>,
    );
    expect(c.words).toBe('Copy the linkCopied');
    expect(c.html).not.toContain('secret');
  });
});

describe('Field', () => {
  const kinds = [
    { kind: 'text', value: REFERENCE, reads: REFERENCE, name: 'textarea' },
    { kind: 'address', value: PAYEE, reads: PAYEE, name: 'textarea' },
    { kind: 'amount', value: '48.50', reads: '48.50', name: 'input' },
    { kind: 'moment', value: '2027-01-05T12:00', reads: EXPIRES, name: 'input' },
  ] as const;
  test.each(kinds)('$kind: the label, the problem, the unit and the hint belong to the input', ({ kind, value, name }) => {
    const f = htmlOf(<Field kind={kind} label="Label" hint="Hint" problem="Problem" unit="USDT" value={value} onChange={never} />);
    const input = f.one(name).attributes;
    expect(f.one('label').attributes.get('for')).toBe(input.get('id'));
    expect(input.get('aria-invalid')).toBe('true');
    const described = (input.get('aria-describedby') ?? '').split(' ').map((id) => f.tags.find((t) => t.attributes.get('id') === id));
    expect(described.map((t) => t?.attributes.get('id')?.split('-').at(-1))).toEqual(['problem', 'unit', 'hint']);
  });
  test.each(kinds)('$kind: with fixed terms "$reads" stands there, as it did under the input, and nothing can be typed', ({ kind, value, reads }) => {
    const [form, fixed] = [false, true].map((f) => htmlOf(<Field fixed={f} kind={kind} label="Label" value={value} onChange={never} />)) as [Html, Html];
    expect(fixed.heard).toBe(`Label${reads}`);
    expect(fixed.html).not.toMatch(/<(input|textarea|label)/);
    expect(wordsIn(form.html.replace(/<textarea.*?<\/textarea>/s, ''))).toBe(fixed.words);
  });
  test('an address is read in groups of four, as the address of the request under it', () => {
    const pieces = (part: ReactNode): string[] => htmlOf(<>{part}</>).tags.filter((t) => t.attributes.get('class') === 'piece').map((t) => t.after);
    const field = (fixed: boolean): string[] => pieces(<Field fixed={fixed} kind="address" label="Label" value={PAYEE} onChange={never} />);
    expect(field(true)).toEqual(pieces(<Address address={PAYEE} whole />));
    expect(field(false)).toEqual(field(true));
  });
  test('what is typed only in part stays as the browser shows it', () => {
    const covered = (kind: 'address' | 'moment', value: string): boolean => htmlOf(<Field kind={kind} label="Label" value={value} onChange={never} />).all('data-read').length > 0;
    expect([covered('moment', '2027-01-05T12:00'), covered('address', PAYEE)]).toEqual([true, true]);
    expect([covered('moment', ''), covered('address', '')]).toEqual([false, false]);
  });
  test('a reference runs in its own direction, typed and fixed as on the page of the payer', () => {
    const directions = (part: ReactNode): string[] => htmlOf(<>{part}</>).all('dir');
    expect(directions(<Machine>{MIXED}</Machine>)).toEqual(['auto']);
    expect(directions(<Field fixed kind="text" label="Label" value={MIXED} onChange={never} />)).toEqual(['auto']);
    // The text that gives the field its size, and the input over it.
    expect(directions(<Field kind="text" label="Label" value={MIXED} onChange={never} />)).toEqual(['auto', 'auto']);
  });
  test('without a problem it claims none', () => expect(htmlOf(<Field kind="text" label="Label" problem={null} value="" onChange={never} />).html).not.toMatch(/aria-invalid|aria-describedby|data-wrong/));
  test('nobody corrects an address, and a phone shows digits for an amount', () => {
    const address = htmlOf(<Field kind="address" label="Label" value="" onChange={never} />).one('textarea').attributes;
    expect(['autocomplete', 'autocorrect', 'autocapitalize', 'spellcheck'].map((a) => address.get(a))).toEqual(['off', 'off', 'none', 'false']);
    expect(htmlOf(<Field kind="amount" label="Label" value="" onChange={never} />).one('input').attributes.get('inputmode')).toBe('decimal');
  });
});

describe('Address', () => {
  test.each([PAYEE, REFUND])('%s in groups: what is selected and copied has no spaces', (address) => {
    const whole = htmlOf(<Address address={address} whole />);
    expect(whole.words).toBe(address);
    expect(whole.tags.filter((t) => t.name === 'wbr')).toHaveLength(Math.ceil(address.replace(/^0x/, '').length / 4));
  });
  test('short: it says whose it is, and the whole one opens without a script', () => {
    const short = htmlOf(<Address address={PAYEE} name="The payee's wallet" copy={never} />);
    const { attributes, after } = short.one('button', 'popovertarget');
    expect(after).toBe(shortHex(PAYEE));
    expect(attributes.get('aria-label')).toBe(`The payee&#x27;s wallet: ${shortHex(PAYEE)}. Show the whole address`);
    expect(short.one('span', 'popover').attributes.get('id')).toBe(attributes.get('popovertarget'));
    expect(short.words).toContain(PAYEE);
  });
});

test.each([WALL, RIGHT_TO_LEFT, EMOJI, STACKED, 'https://example.com', '<a href="https://example.com">x</a>', '&lt;'])('Machine shows %s as it came, in its own direction, and as nothing but text', (text) => {
  const m = htmlOf(<Machine>{text}</Machine>);
  expect(m.tags.map((t) => t.name)).toEqual(['bdi']);
  expect(m.one('bdi').attributes.get('dir')).toBe('auto');
  expect(m.words).toBe(text);
});

describe('Amount', () => {
  test('always says its currency', () => {
    expect(htmlOf(<Amount value="48.50" unit="USDT" />).words).toBe('48.50 USDT');
    expect(htmlOf(<Amount size="large" value="48.50" unit="USDT" on="on BNB Chain" />).words).toBe('48.50 USDTon BNB Chain');
  });
  test('a longer one is written smaller, so that its currency stays beside it, also while it is typed or being read', () => {
    const sizeOf = (part: ReactNode): string | undefined => htmlOf(<>{part}</>).all('data-chars')[0];
    const sizes = (value: string): (string | undefined)[] => [
      sizeOf(<Amount size="large" value={value} unit="USDT" />),
      sizeOf(<Amount size="large" value={<Holding like={value} name="Being read" />} unit="USDT" />),
      sizeOf(<Field kind="amount" label="Label" value={value} unit="USDT" onChange={never} />),
    ];
    expect(sizes('48.50')).toEqual([undefined, undefined, undefined]);
    expect(sizes('500.00')).toEqual(['6', '6', '6']);
    expect(sizes('499.999999')).toEqual(['10', '10', '10']);
    // No request has an amount like these. They break instead of leaving the sheet.
    for (const hostile of ['1234567.12345', 'W'.repeat(8)]) expect(sizes(hostile)).toEqual(['long', 'long', 'long']);
  });
});

describe('Holding', () => {
  const held = (like: ReactNode): ReactNode => <Holding like={like} name="Being read" />;
  test.each([
    ['a text', held('0.0692')],
    ['a whole address', held(<Address address={REQUEST} whole />)],
    ['the terms of a request', <Terms reference={held(REFERENCE)} amount={held('48.50')} unit="USDT" on="on BNB Chain" facts={[{ name: 'Expires', value: held(EXPIRES) }]} crossed="drawn" />],
    ['what a check found', <Checks name="Checks" heads={HEADS} checks={[{ mark: 'now', word: 'Checking', what: 'First', expected: held('48.50 USDT'), found: held('48.50 USDT on 3 Jan'), sources: [] }]} />],
  ])('%s: nobody hears a value that is not there yet', (_, part) => {
    const { words, heard } = htmlOf(<>{part}</>);
    expect(words).toMatch(/0\.0692|0xCecA|48\.50/);
    expect(heard).toContain('Being read');
    expect(heard).not.toMatch(/0\.0692|0xCecA|48\.50|Server rent|5 Jan/);
  });
});

test('Mark: only what is under way turns', () => {
  const turns = (state: MarkState): boolean => htmlOf(<Mark state={state}>Word</Mark>).all('class').includes('mark-quarter');
  expect((['waiting', 'now', 'partway', 'done', 'refused', 'unknown'] as const).filter(turns)).toEqual(['now']);
});

test('Terms: the reference says whose words it is, also when there are none', () => {
  const said = (reference: string): string => htmlOf(<Terms reference={reference} amount="48.50" unit="USDT" on="on BNB Chain" facts={[]} crossed="no" />).words;
  expect(said('Paid. Nothing to do.')).toBe('Reference, written by the payeePaid. Nothing to do.48.50 USDTon BNB Chain');
  expect(said('')).toBe('Reference, written by the payeeNo reference48.50 USDTon BNB Chain');
});

test('Folded: closed behind its title, and it opens without a script', () => {
  const { html, one } = htmlOf(<Folded title="The wallet did not send it">Three questions</Folded>);
  expect(one('details').attributes.has('open')).toBe(false);
  expect(html).toMatch(/<summary>.*The wallet did not send it<\/summary>.*Three questions/);
});

test('Band: what is public has its value and its time, the rest says when', () => {
  const band = htmlOf(
    <Band
      title="Everyone can see"
      facts={[
        { name: 'USDT arrived', when: 'once it arrived', value: '48.50 USDT', time: '3 Jan 2027, 10:42 UTC' },
        { name: 'Payee', when: 'once settled' },
      ]}
    />,
  );
  expect(band.words).toContain('1 of 2');
  expect(band.html).toContain('<div class="fact" data-public="true"><dt>USDT arrived</dt><dd><span class="fact-when" aria-hidden="true">once it arrived</span>');
  expect(band.html).toContain('<div class="fact"><dt>Payee</dt><dd><span class="fact-when">once settled</span>');
});

describe('Steps', () => {
  const list = (steps: Step[]) => htmlOf(<Steps name="The steps of the payment" steps={steps} />);
  const heardMarks = (html: ReturnType<typeof list>): string[] => html.tags.filter((t) => t.name === 'svg').map((t) => t.attributes.get('aria-label') ?? 'hidden');

  test('a time takes the place of "Done", and never that of a word about something wrong', () => {
    const steps = list([
      { mark: 'done', word: 'Done', text: 'Sent from the wallet' },
      { mark: 'done', word: 'Done', text: 'Seen on Zcash', time: '10:33 UTC' },
      { mark: 'refused', word: 'Failed', text: 'The route could not convert it', time: '10:42 UTC' },
      { mark: 'waiting', word: 'Waiting', text: 'Settled to the payee' },
    ]);
    expect(steps.words).toBe('Sent from the walletDoneSeen on Zcash10:33 UTCThe route could not convert itFailed10:42 UTCSettled to the payeeWaiting');
    expect(heardMarks(steps)).toEqual(['hidden', 'Done', 'hidden', 'hidden']);
    expect(steps.all('aria-current')).toEqual([]);
  });

  test('the text of the current step is its word, also where it waits for a person', () => {
    for (const step of [{ mark: 'now', word: 'Under way', text: 'Waiting for the route' }, { mark: 'partway', word: 'Waiting', text: 'Waits to be settled' }] as const) {
      const steps = list([{ mark: 'done', word: 'Done', text: 'Seen on Zcash', time: '10:33 UTC' }, step]);
      expect(steps.one('li', 'aria-current').attributes.get('aria-current')).toBe('step');
      expect(steps.words).toBe(`Seen on Zcash10:33 UTC${step.text}`);
      expect(heardMarks(steps)).toEqual(['Done', step.word]);
    }
  });
});

describe('Checks', () => {
  const pass: Check = { mark: 'done', word: 'Pass', what: 'First', expected: '1', found: '1', sources: [{ text: 'BNB Chain', href: 'https://bscscan.com/tx/0x', took: '0.8 s' }] };
  const list = (...checks: Check[]) => htmlOf(<Checks name="Checks" heads={HEADS} checks={checks} />);
  test('each row says what, who was asked and what came out, and unfolds what was expected, what was found and the way to the record', () => {
    const { html, words, one } = list(pass);
    expect(words).toBe('First BNB Chain 0.8 s PassExpected 1 Found 1 Source BNB Chain 0.8 s');
    expect(html.slice(0, html.indexOf('</summary>'))).not.toContain('<a ');
    expect(one('a').attributes.get('rel')).toBe('noreferrer');
  });
  test('one that did not pass is unfolded from the start', () => {
    const open = (mark: MarkState): boolean => list({ ...pass, mark }).one('details').attributes.has('open');
    expect((['waiting', 'now', 'done', 'refused', 'unknown'] as const).filter(open)).toEqual(['refused', 'unknown']);
  });
  test('one with nothing to unfold cannot be pressed', () => {
    const { tags, words } = list({ mark: 'waiting', word: 'Waiting', what: 'Second', sources: [] });
    expect(tags.filter((t) => ['details', 'summary', 'button'].includes(t.name))).toEqual([]);
    expect(words).toContain('Second');
    expect(words).toContain('Waiting');
  });
});

test('Tabs: one stop for the keyboard, and the panel has the name of the chosen tab', () => {
  const tabs = [{ id: 'payee', title: 'The payee asks' }, { id: 'payer', title: 'The payer pays' }];
  const both = htmlOf(
    <>
      <Tabs name="Whose view" tabs={tabs} selected="payer" onSelect={never} panel="view" />
      <TabPanel id="view" selected="payer">
        x
      </TabPanel>
    </>,
  );
  expect(both.tags.filter((t) => t.attributes.get('role') === 'tab').map((t) => [t.attributes.get('aria-selected'), t.attributes.get('tabindex'), t.attributes.get('aria-controls')])).toEqual([['false', '-1', 'view'], ['true', '0', 'view']]);
  expect(both.one('div', 'role', 'tabpanel').attributes.get('aria-labelledby')).toBe(both.one('button', 'aria-selected', 'true').attributes.get('id'));
});

test('Tick: the whole sentence is the label', () => {
  const t = htmlOf(
    <Tick checked onChange={never}>
      I accept the terms of use.
    </Tick>,
  );
  expect(t.html).toMatch(/^<label .*<input type="checkbox" checked=""\/><span>I accept the terms of use\.<\/span><\/label>$/);
});

test('the strokes stand only on fixed terms, and move only when they are being drawn', () => {
  const crossing = (crossed: 'no' | 'drawing' | 'drawn') => htmlOf(<Terms reference="Rent" amount="48.50" unit="USDT" on="on BNB Chain" facts={[]} crossed={crossed} />).tags.find((t) => t.attributes.get('class') === 'crossing')?.attributes;
  expect(crossing('no')).toBeUndefined();
  expect(crossing('drawn')?.has('data-drawing')).toBe(false);
  expect(crossing('drawing')?.has('data-drawing')).toBe(true);
  expect(crossing('drawn')?.get('aria-label')).toContain('payee only');
  expect(htmlOf(<Face crossed="no">x</Face>).words).toBe('x');
});

describe('Frame', () => {
  const frame = htmlOf(
    <Frame home="/" band="Simulation. No wallet, no money, no network." navigation={[{ href: '/new', text: 'New request', current: true }, { href: '/r', text: 'Check a receipt', current: false }]} more={[{ href: '/elsewhere', text: 'Source code', away: true }]} foot="The foot">
      x
    </Frame>,
  );
  test('without a script the first stop of the keyboard leads past everything', () => {
    expect(frame.tags.find((t) => t.name === 'a')?.attributes.get('href')).toBe('#main');
    expect(frame.one('main').attributes.get('id')).toBe('main');
  });
  test('where a script is still to come nothing leads to a place on the page: that would throw away the request behind the #', () => {
    expect(frame.html.replace(/<noscript>.*?<\/noscript>/gs, '')).not.toContain('href="#');
  });
  test('the navigation opens without a script, and says where one is', () => {
    expect(frame.one('nav', 'popover').attributes.get('id')).toBe(frame.one('button').attributes.get('popovertarget'));
    expect(frame.all('aria-current')).toEqual(['page', 'page']);
  });
  test('the band of the simulation stands first and has nothing to close it', () => {
    expect(frame.html.indexOf('Simulation.')).toBeLessThan(frame.html.indexOf('<header'));
    expect(frame.html).toMatch(/<aside class="frame-band px-frame">[^<]*<\/aside>/);
  });
});
