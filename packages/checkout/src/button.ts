// The file for the shop's page: <payee-only>. It adds to a link that works without it. It makes no request for a payment,
// asks nobody but the shop's own server, keeps nothing, and decides nothing: what it shows is for the buyer's eyes.
import { moment, readLink, type LinkTerms } from './link.ts';
import { Watch, askStatus, readAnswer, type Answer } from './watch.ts';

/** What the shop's server answers, as `readPayment` of the server file gives it. */
export type PaymentState = 'open' | 'part' | 'arrived' | 'paid' | 'overpaid' | 'unread';
export interface PaymentStatus {
  state: PaymentState;
  expired: boolean;
}

/**
 * What the button shows. `checking`: the shop has not answered for the first time. `ready`: it can be pressed. `opened`:
 * it was pressed. `unreachable`: the shop did not answer. Only `ready` and `opened` hold a way to pay.
 */
export type ButtonState = 'checking' | 'ready' | 'opened' | 'expired' | 'unreachable' | Exclude<PaymentState, 'open'>;

const TEXTS = {
  /** The main press. Empty: the words of the shop's own link. */
  pay: '',
  amount: '{amount} USDT',
  before: 'Pay before {time}',
  checking: 'Checking this order',
  ready: 'If you have already paid, do not pay again.',
  opened: 'The payment page was opened in another tab.',
  'opened-more': 'When you have paid, come back here and wait. Do not pay twice.',
  reopen: 'Open the payment page again',
  part: 'Only a part of the amount has come.',
  'part-more': 'Do not use the payment page again: it asks for the full amount. Ask the shop what to do.',
  arrived: 'The money has arrived.',
  'arrived-more': 'It still has to be settled to the shop, and you have nothing to do for that. Do not pay again.',
  paid: 'Paid.',
  'paid-more': 'The shop has the full amount.',
  overpaid: 'Paid, and more than the amount.',
  'overpaid-more': 'The shop has all of it. Ask the shop about the rest.',
  expired: 'The time to pay is over.',
  'expired-more': 'If you have paid, wait and do not pay again. If not, ask the shop for a new order.',
  unread: 'The shop could not read the payment.',
  'unread-more': 'This says nothing about your money. If you have paid, wait and do not pay again.',
  unreachable: 'The shop does not answer.',
  'unreachable-more': 'This says nothing about your money. If you have paid, wait and do not pay again.',
  again: 'Check again',
  stopped: 'This page has stopped checking by itself.',
};
/** Every sentence, by its name. Each can also be an attribute: `text-opened-more="…"`. */
export type ButtonTexts = typeof TEXTS;

const CSS = `
:host { display: block }
:host([hidden]) { display: none }
[hidden] { display: none !important }
.box {
  --background: var(--payee-only-background, #efdb8a);
  --ink: var(--payee-only-ink, #0b0b09);
  --radius: var(--payee-only-radius, .5em);
  font-family: var(--payee-only-font, inherit);
  font-size: 1em; line-height: 1.45; letter-spacing: normal; text-transform: none; text-align: start; white-space: normal; overflow-wrap: break-word;
}
p { margin: 0; unicode-bidi: plaintext }
.amount { font-size: 1.375em; font-weight: 650 }
.before, .note { font-size: .9375em }
.note { margin-top: .75em }
.said { display: flex; flex-wrap: wrap; column-gap: .6em; margin-top: 1em }
.said div { flex: 1 1 8em }
.said svg { width: 1.25em; height: 1.25em; margin-top: .1em; fill: currentColor; fill-rule: evenodd }
.what { font-weight: 650 }
.press, .again { box-sizing: border-box; min-height: max(2.75em, 44px); font: inherit; color: inherit; cursor: pointer }
.press { display: inline-flex; align-items: center; margin-top: .25em; text-underline-offset: .25em }
.again { display: block; margin-top: 1em; padding: .5em 1em; border: 1px solid; border-radius: var(--radius); background: none }
.main {
  display: flex; flex-wrap: wrap; justify-content: center; gap: 0 .6em; min-height: max(3em, 48px); margin-top: 1em; padding: .7em 4%;
  border: 1px solid color-mix(in srgb, var(--ink) 35%, var(--background)); border-radius: var(--radius);
  background: var(--background); color: var(--ink); font-weight: 600; text-align: center; text-decoration: none;
}
.main svg { flex: none; width: 1.0625em; height: 1em; fill: none; stroke: currentColor; stroke-width: 2.25 }
.main[href]:hover { background: color-mix(in srgb, var(--background) 82%, var(--ink)) }
[aria-disabled] { opacity: .7; cursor: default }
:focus-visible { outline: 3px solid; outline-offset: 3px }
`;

const DISC = 'M10 1a9 9 0 1 1 0 18 9 9 0 0 1 0-18z';
const RING = `${DISC}m0 1.6a7.4 7.4 0 1 0 0 14.8 7.4 7.4 0 0 0 0-14.8z`;
const MARKS = {
  /** A ring: something is on its way. */
  ring: RING,
  half: `${DISC}m0 1.6a7.4 7.4 0 0 0 0 14.8z`,
  done: `${DISC}M6.6 9.7l-1.2 1.2 3.53 3.54 5.7-6.37-1.26-1.14-4.5 5.03z`,
  note: `${RING}M9.15 5.5h1.7v6h-1.7zm0 7.3h1.7v1.7h-1.7z`,
};
const MARK_OF: Partial<Record<ButtonState, keyof typeof MARKS>> = { opened: 'ring', part: 'half', arrived: 'half', paid: 'done', overpaid: 'done' };

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className: string, ...inside: Node[]): HTMLElementTagNameMap[K] => {
  const e = document.createElement(tag);
  e.className = className;
  e.append(...inside);
  return e;
};
/** A drawing with one path: a mark when it is filled, the logo when it is drawn as lines. */
function drawing(box: string, line: string): SVGPathElement {
  const [svg, path] = ['svg', 'path'].map((tag) => document.createElementNS('http://www.w3.org/2000/svg', tag)) as [SVGSVGElement, SVGPathElement];
  svg.setAttribute('viewBox', box);
  svg.setAttribute('aria-hidden', 'true');
  path.setAttribute('d', line);
  svg.append(path);
  return path;
}
const write = (e: HTMLElement, text: string): void => void (e.textContent !== text && (e.textContent = text));

/** Where there is no page, as in a server that renders one, this file can be imported all the same. */
const Base = (globalThis.HTMLElement ?? class {}) as typeof HTMLElement;
const DOUBLE_PRESS = 1000;

/** `<payee-only status="/orders/8f…/status"><a href="https://…/pay#v1…">Pay from shielded ZEC</a></payee-only>` */
export class PayeeOnlyElement extends Base {
  static readonly observedAttributes: readonly string[] = ['status', 'lang', ...Object.keys(TEXTS).map((name) => `text-${name}`)];

  #check: PayeeOnlyElement['check'] = null;
  #texts: Partial<ButtonTexts> = {};
  #watch: Watch | null = null;
  #changes: MutationObserver | null = null;
  /** Where the state comes from: the address, or the word for a function of the page. */
  #source: string | null = null;
  #href = '';
  #terms: LinkTerms | null = null;
  #answer: Answer | undefined;
  #stopped = false;
  /** "Check again" was pressed, and no answer has come. */
  #busy = false;
  #pressedAt: number | null = null;
  #state: ButtonState = 'checking';

  #plain!: HTMLSlotElement;
  #box!: HTMLElement;
  #amount!: HTMLElement;
  #before!: HTMLElement;
  #said!: HTMLElement;
  #mark!: SVGPathElement;
  #what!: HTMLElement;
  #more!: HTMLElement;
  #press!: HTMLAnchorElement;
  #strokes!: Element;
  #label!: HTMLElement;
  #again!: HTMLButtonElement;
  #note!: HTMLElement;

  constructor() {
    super();
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(CSS);
    const root = this.attachShadow({ mode: 'open' });
    root.adoptedStyleSheets = [sheet];
    this.#plain = document.createElement('slot');
    this.#mark = drawing('0 0 20 20', '');
    this.#strokes = drawing('0 0 17 16', 'M1 15.5l6-15M10 15.5l6-15').ownerSVGElement!;
    this.#box = make('div', 'box',
      (this.#amount = make('p', 'amount')),
      (this.#before = make('p', 'before')),
      // It stays in the page and only its words change, so that a screen reader says each change once.
      (this.#said = make('div', '')),
      (this.#press = make('a', 'press', this.#strokes, (this.#label = make('span', '')))),
      (this.#again = make('button', 'again')),
      (this.#note = make('p', 'note')),
    );
    this.#said.setAttribute('role', 'status');
    this.#what = make('p', 'what');
    this.#more = make('p', 'more');
    this.#box.tabIndex = -1;
    this.#box.hidden = true;
    this.#press.target = '_blank';
    this.#press.rel = 'noopener noreferrer';
    this.#again.type = 'button';
    this.#press.addEventListener('click', this.#pressed);
    this.#press.addEventListener('auxclick', (e) => e.button === 1 && this.#pressed(e));
    this.#again.addEventListener('click', () => {
      if (this.#busy) return;
      this.#busy = true;
      this.#watch?.again();
      this.#show();
    });
    root.append(this.#plain, this.#box);
  }

  /** What the button shows now. */
  get state(): ButtonState {
    return this.#state;
  }

  /** In place of `status`: a function of the page that learns the state. Anything but a PaymentStatus counts as unread; when it fails, as unreachable. */
  get check(): ((signal: AbortSignal) => Promise<PaymentStatus>) | null {
    return this.#check;
  }
  set check(check) {
    this.#check = typeof check === 'function' ? check : null;
    this.#read();
  }

  /** Asks for the state now: for a page that has learned in another way that something has come. */
  refresh(): void {
    this.#watch?.ask();
  }

  /** Sentences of the shop's own, by name. An attribute goes before. */
  get texts(): Partial<ButtonTexts> {
    return this.#texts;
  }
  set texts(texts) {
    this.#texts = texts ?? {};
    this.#show();
  }

  connectedCallback(): void {
    // What a page has set before this file was loaded stands in the way of the accessors.
    for (const [name, value] of Object.entries(this)) {
      if (name !== 'check' && name !== 'texts') continue;
      delete (this as Partial<PayeeOnlyElement>)[name];
      (this as Record<string, unknown>)[name] = value;
    }
    this.#changes = new MutationObserver(() => this.#read());
    this.#changes.observe(this, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['href'] });
    document.addEventListener('visibilitychange', this.#visible);
    this.#read();
  }

  disconnectedCallback(): void {
    this.#changes?.disconnect();
    document.removeEventListener('visibilitychange', this.#visible);
    this.#end();
  }

  attributeChangedCallback(name: string): void {
    if (name === 'status') this.#read();
    else this.#show();
  }

  #visible = (): void => (document.hidden ? this.#watch?.hidden() : this.#watch?.ask());

  #end(): void {
    this.#watch?.end();
    this.#watch = null;
    this.#source = null;
  }

  /** The shop's own address for the state, or null. Another origin is never asked. */
  #status(): string | null {
    const given = this.getAttribute('status');
    if (!given) return null;
    try {
      const url = new URL(given, document.baseURI);
      if (url.origin === location.origin) return url.href;
    } catch {
      // Said below.
    }
    console.error('<payee-only>: status must be an address of this site');
    return null;
  }

  /** Reads what the shop has put here. Without a link that it can read, or a way to learn the state, the plain link stays as it is. */
  #read(): void {
    if (!this.isConnected) return;
    const link = this.querySelector('a');
    const href = link?.href ?? '';
    const terms = readLink(href);
    // A page that renders again often sets a new function that does the same. The last answer stays, and the pace.
    const source = this.#check ? 'check' : this.#status();
    this.#plain.hidden = !!(terms && source);
    this.#box.hidden = !this.#plain.hidden;
    if (!terms || !source) return this.#end();
    if (href !== this.#href || source !== this.#source || !this.#watch) {
      this.#end();
      if (href !== this.#href) this.#pressedAt = null;
      this.#href = href;
      this.#source = source;
      this.#terms = terms;
      this.#answer = undefined;
      this.#stopped = this.#busy = false;
      const question = async (signal: AbortSignal): Promise<Answer> => (this.#check ? readAnswer(await this.#check(signal)) : askStatus(source, signal));
      this.#watch = new Watch(question, this.#told, () => !document.hidden, terms.expiry);
      if (this.#pressedAt !== null) this.#watch.press();
      this.#watch.ask();
    }
    this.#show();
  }

  #told = (answer: Answer, stopped: boolean): void => {
    this.#answer = answer;
    this.#stopped = stopped;
    this.#busy = false;
    this.#show();
  };

  #pressed = (e: Event): void => {
    // The second half of a double press would open the page twice.
    if (this.#pressedAt !== null && Date.now() - this.#pressedAt < DOUBLE_PRESS) return e.preventDefault();
    this.#pressedAt = Date.now();
    this.#watch?.press();
    this.#show();
  };

  #now(): ButtonState {
    const answer = this.#answer;
    if (answer === undefined) return 'checking';
    if (answer === null) return 'unreachable';
    if (answer.state !== 'open') return answer.state;
    return answer.expired ? 'expired' : this.#pressedAt === null ? 'ready' : 'opened';
  }

  #text(name: keyof ButtonTexts): string {
    return this.getAttribute(`text-${name}`) ?? this.#texts[name] ?? TEXTS[name];
  }

  #show(): void {
    if (this.#box.hidden || !this.#terms) return;
    const before = this.#state;
    const state = (this.#state = this.#now());
    const focused = this.shadowRoot!.activeElement as HTMLElement | null;
    const main = state === 'ready' || state === 'checking';
    const canPay = state === 'ready' || state === 'opened';
    this.#box.lang = this.lang || 'en';
    write(this.#amount, this.#text('amount').replace('{amount}', this.#terms.amount));
    write(this.#before, this.#text('before').replace('{time}', moment(this.#terms.expiry, this.lang)));
    this.#before.hidden = !main && state !== 'opened';

    this.#said.className = main ? '' : 'said';
    if (main) this.#said.replaceChildren();
    else {
      this.#mark.setAttribute('d', MARKS[MARK_OF[state] ?? 'note']);
      write(this.#what, this.#text(state));
      write(this.#more, this.#text(`${state}-more`));
      if (!this.#said.firstChild) this.#said.append(this.#mark.ownerSVGElement!, make('div', '', this.#what, this.#more));
    }

    this.#press.hidden = !main && !canPay;
    this.#press.className = main ? 'press main' : 'press';
    this.#strokes.toggleAttribute('hidden', !main);
    write(this.#label, state === 'checking' ? this.#text('checking') : main ? this.#text('pay') || this.querySelector('a')?.textContent?.trim() || 'Pay from shielded ZEC' : this.#text('reopen'));
    if (canPay) this.#press.href = this.#href;
    else this.#press.removeAttribute('href');
    // Without an address it is no link, and nothing can be pressed.
    this.#press.role = state === 'checking' ? 'link' : null;
    this.#press.ariaDisabled = state === 'checking' ? 'true' : null;

    this.#again.hidden = !(this.#stopped || state === 'expired' || state === 'unread' || state === 'unreachable');
    write(this.#again, this.#text(this.#busy ? 'checking' : 'again'));
    this.#again.ariaDisabled = this.#busy ? 'true' : null;
    write(this.#note, `${this.#stopped ? this.#text('stopped') : ''} ${main ? this.#text('ready') : ''}`.trim());
    this.#note.hidden = !main && !this.#stopped;

    // The place of the keyboard must not get lost with the thing that it stood on.
    if (focused?.hidden) this.#box.focus({ preventScroll: true });
    if (state !== before && state !== 'checking') {
      this.dispatchEvent(new CustomEvent('payeeonly:state', { bubbles: true, detail: { state, expired: this.#answer?.expired ?? false } }));
    }
  }
}

declare global {
  interface HTMLElementTagNameMap {
    'payee-only': PayeeOnlyElement;
  }
  /** What `document`, `window` and every element listen to. */
  interface GlobalEventHandlersEventMap {
    /** For the eyes only, such as a line of thanks. Goods are shipped by the server. */
    'payeeonly:state': CustomEvent<{ state: ButtonState; expired: boolean }>;
  }
}

if (globalThis.customElements && !customElements.get('payee-only')) customElements.define('payee-only', PayeeOnlyElement);
