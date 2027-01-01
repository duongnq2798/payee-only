// Drives the page /_kit in Chrome. `tsx drives/kit.ts <part> [width …]` runs one part, without an argument all of them:
//   axe       no finding of axe-core, also with everything open; and the contrast of the labels that axe leaves out
//   keyboard  every stop has a ring, stands in view and has a name; menu, address, tabs and a button that is off
//   focus     it stays with the person when what had it goes away, and each change is said once
//   once      the second press of a double click and a key that is held do nothing
//   older     where a browser cannot put a slip beside its address, it stands in the middle of the window
//   typing    the comma of a phone, and a press that ends the typing in a field
//   targets   everything that is pressed is 44 pixels high and wide
//   motion    what moves and for how long; with reduced motion every end state at once
//   narrow    no sideways scroll and no text out of its place, in any window from 320 pixels and with text of twice the size
//   places    where the columns, the lines and the parts of a page stand
//   paper     the page in print: ink on white, whole addresses, nothing to press
//   fonts     no line moves when the fonts arrive, unless a text breaks at another word
//   steady    nothing moves when a value arrives, terms are fixed, a button is busy or a fact becomes public
//   classes   every class on the page has a rule
//   grounds   the whole page in the clear: what axe and the eye ask for, the focus, a hover, the code, and a ground in a ground
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isDeepStrictEqual } from 'node:util';
import type { Locator, Page } from 'playwright-core';
import { AMOUNT, MIXED } from '../src/kit/workshop/data.ts';
import { DESKTOP, PHONE, TABLET, devSite, inChrome, type Open, type View } from './harness.ts';

let wrong = 0;
function see(what: string, found: unknown, expected: unknown): void {
  const right = isDeepStrictEqual(found, expected);
  if (!right) wrong++;
  console.log(right ? `right  ${what}` : `WRONG  ${what}\n       found    ${JSON.stringify(found)}\n       expected ${JSON.stringify(expected)}`);
}
const KIT = '/_kit';
const TABS = '[data-part^="Tabs"]';
const viewOf = (width: number): View => [TABLET, DESKTOP].find((v) => v.width === width) ?? { ...PHONE, width };
const press = (page: Page, name: string, at = 0): Promise<void> => page.getByRole('button', { name, exact: true }).nth(at).click();
/** Waits for it, and not for ever: the check after it says what did not come. */
const comes = (of: Locator): Promise<void> => of.waitFor({ state: 'attached', timeout: 5_000 }).catch(() => {});
const rest = (page: Page): Promise<unknown> => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running' || (a.effect?.getTiming().iterations ?? 1) === Infinity));

// ---- axe ----

const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
interface Finding {
  id: string;
  nodes: { target: unknown[]; failureSummary?: string }[];
}
async function findings(page: Page): Promise<string[]> {
  await page.evaluate(AXE);
  const found = await page.evaluate(() => (globalThis as unknown as { axe: { run(): Promise<{ violations: Finding[] }> } }).axe.run().then((r) => r.violations));
  return found.flatMap((f) => f.nodes.map((n) => `${f.id}: ${n.target.join(' ')} ${n.failureSummary?.split('\n')[1]?.trim() ?? ''}`));
}

/** The label that a button shows, against the button. axe has no answer where one label lies over another, or where a button is off. */
const faint = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const light = (colour: string): number => {
      const [r = 0, g = 0, b = 0] = (colour.match(/[\d.]+/g) ?? []).map((v) => Number(v) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    return [...document.querySelectorAll<HTMLElement>('.button[data-kind=ink], .button[data-kind=gold]')].flatMap((button) => {
      const label = button.querySelector('.labels > :not([aria-hidden])') ?? button;
      // A button that is off has no plane: its label stands on what is behind it.
      let plane: Element = button;
      while (getComputedStyle(plane).backgroundColor === 'rgba(0, 0, 0, 0)' && plane.parentElement) plane = plane.parentElement;
      const [dark = 0, bright = 0] = [light(getComputedStyle(label.querySelector('.mark-word') ?? label).color), light(getComputedStyle(plane).backgroundColor)].sort((a, b) => a - b);
      const contrast = (bright + 0.05) / (dark + 0.05);
      return contrast < 4.5 ? [`${label.textContent} ${contrast.toFixed(2)}`] : [];
    });
  });

async function axe(open: Open, width: number): Promise<void> {
  const { page, problems } = await open(KIT, viewOf(width));
  await page.context().grantPermissions(['clipboard-write']);
  see(`${width}: axe finds nothing`, await findings(page), []);
  see(`${width}: every button can be read, also while it is busy`, await faint(page), []);
  await page.getByRole('button', { name: 'Copy the receipt link' }).last().evaluate((el: HTMLElement) => el.click());
  await page.locator('.sheet .labels > :not([aria-hidden])', { hasText: 'Copied' }).waitFor();
  see(`${width}: and when it says that it has copied`, await faint(page), []);
  await press(page, 'With the band of a simulation');
  await press(page, 'Create the request');
  await press(page, 'Copy where the browser refuses');
  await press(page, 'The values arrive');
  await rest(page);
  see(`${width}: nothing with a band, fixed terms, a refused copy and values`, await findings(page), []);
  if (width < 960) {
    await press(page, 'Menu');
    see(`${width}: nothing with an open menu`, await findings(page), []);
    await page.keyboard.press('Escape');
  }
  await page.locator('#pay .address').first().click();
  see(`${width}: nothing with an open address`, await findings(page), []);
  see(`${width}: no problem on the page`, problems, []);
  await page.context().close();
}

// ---- The keyboard ----

interface Stop {
  name: string;
  ring: boolean;
  seen: boolean;
}
/** The element that has the focus: what a person reads on it, whether its ring is there, and whether anything covers it. */
const stop = (page: Page): Promise<Stop | null> =>
  page.evaluate(() => {
    const el = document.activeElement;
    if (!el || el === document.body) return null;
    const { outlineStyle, outlineWidth } = getComputedStyle(el.closest('.field-box') ?? el);
    const { left, top, width, height } = el.getBoundingClientRect();
    const over = document.elementFromPoint(left + width / 2, top + Math.min(height / 2, 200));
    const label = el.id ? document.querySelector(`label[for="${el.id}"]`) : el.closest('label');
    return { name: (el.getAttribute('aria-label') ?? label?.textContent ?? (el as HTMLElement).innerText).trim(), ring: outlineStyle === 'solid' && outlineWidth === '2px', seen: over !== null && (el.contains(over) || over.contains(el)) };
  });

async function keyboard(open: Open): Promise<void> {
  const { page, problems } = await open(`${KIT}#v1.a-request`);
  const focused = (): Promise<string> => stop(page).then((s) => s?.name ?? 'nothing');
  await page.keyboard.press('Tab');
  see('the first stop leads past the head', await focused(), 'Skip to content');
  await page.keyboard.press('Enter');
  see('and it does', await page.evaluate(() => document.activeElement?.id), 'main');
  see('and the request stays in the address', await page.evaluate(() => location.hash), '#v1.a-request');

  // By the keyboard: after a mouse the browser draws no ring where a script puts the focus.
  await page.getByRole('button', { name: 'With the band of a simulation' }).focus();
  await page.keyboard.press('Enter');
  await page.locator('.skip').focus();
  const stops: Stop[] = [];
  for (let s = await stop(page); s && stops.length < 500; s = await stop(page)) {
    stops.push(s);
    await page.keyboard.press('Tab');
  }
  console.log(`       ${stops.length} stops`);
  see('Tab leads through the whole page', stops.length > 80 && stops.at(-1)?.name === 'Terms of use', true);
  see('every stop has a name', stops.filter((s) => s.name === ''), []);
  see('every stop has a ring', stops.filter((s) => !s.ring), []);
  see('nothing covers a stop, also not the band of the simulation', stops.filter((s) => !s.seen), []);

  const address = page.locator('#pay .address').first();
  const slip = page.locator('.slip:popover-open');
  await address.focus();
  await page.keyboard.press('Enter');
  see('Enter opens the whole address', await slip.count(), 1);
  await page.keyboard.press('Tab');
  see('the next stop copies it', await focused(), 'Copy the address');
  await page.keyboard.press('Escape');
  see('Escape closes it', await slip.count(), 0);
  see('and leads back', await address.evaluate((el) => el === document.activeElement), true);

  // The tabs stand once more on each of the two grounds.
  const tabs = page.locator(TABS);
  await tabs.getByRole('tab', { selected: true }).focus();
  see('tabs that stand under each other say so', await tabs.getByRole('tablist').getAttribute('aria-orientation'), 'vertical');
  await page.evaluate(() => addEventListener('keydown', (e) => Object.assign(window, { taken: e.defaultPrevented })));
  await page.keyboard.press('Alt+ArrowRight');
  see('Alt with an arrow belongs to the browser', [await page.evaluate(() => (window as unknown as { taken: boolean }).taken), await focused()], [false, 'The payee asks\nan exact amount, an address that can pay only the payee']);
  const chosen = async (key: string): Promise<string[]> => {
    await page.keyboard.press(key);
    return [await focused(), await tabs.getByRole('tab', { selected: true }).innerText(), await tabs.getByRole('tabpanel').innerText()].map((t) => t.split('\n')[0]?.replace(/(asks|pays|checks).*/, '$1') ?? '');
  };
  let standing = 'The payee asks';
  for (const [key, title] of [['ArrowDown', 'The payer pays'], ['End', 'Anyone checks'], ['ArrowRight', 'The payee asks'], ['ArrowUp', 'Anyone checks'], ['Home', 'The payee asks']] as const) {
    const before = (await chosen(key)).slice(1);
    see(`${key}: the focus goes to "${title}", and nothing is chosen by that`, [await focused().then((t) => t.startsWith(title)), ...before], [true, standing, standing]);
    see('Enter chooses it, with its panel', await chosen('Enter'), [title, title, title]);
    standing = title;
  }

  await page.locator('#pay .body-view:not([inert]) .tick input').first().focus();
  await page.keyboard.press('Space');
  const pay = page.getByRole('button', { name: 'Pay from shielded ZEC' }).first();
  await pay.focus();
  see('a button that is off can be reached', await focused(), 'Pay from shielded ZEC');
  see('and says why', await pay.evaluate((el) => document.getElementById(el.getAttribute('aria-describedby') ?? '')?.textContent), 'Accept the terms of use first. The exact amount in ZEC is asked for after that.');
  await page.keyboard.press('Enter');
  see('pressing it does nothing', await page.locator('#pay > :first-child').getByText('Everyone will see').count(), 1);
  see('no problem on the page', problems, []);
  await page.context().close();

  const { page: phone } = await open(KIT, PHONE);
  see('on a phone the tabs stand in a row', await phone.locator(TABS).getByRole('tablist').getAttribute('aria-orientation'), null);
  const menu = phone.locator('.menu:popover-open');
  await phone.getByRole('button', { name: 'Menu' }).focus();
  await phone.keyboard.press('Enter');
  see('on a phone Enter opens the menu', await menu.count(), 1);
  await phone.keyboard.press('Tab');
  see('the next stop is its first page', await stop(phone).then((s) => s?.name), 'New request');
  await phone.keyboard.press('Escape');
  see('Escape closes it', await menu.count(), 0);
  see('and leads back to the word', await stop(phone).then((s) => s?.name), 'Menu');
  await phone.context().close();
}

// ---- The focus ----

const CROSSING = '#new > :first-child';
const PAYMENT = '#pay > :last-child';
const QUOTE = '#pay > :first-child';

async function focus(open: Open): Promise<void> {
  const { page, problems } = await open(KIT);
  const on = (): Promise<string> => page.evaluate(() => (document.activeElement === document.body ? 'nothing' : ((document.activeElement as HTMLElement).innerText.split('\n')[0] ?? '')));
  const press = async (scope: string, name: string): Promise<void> => {
    await page.locator(scope).getByRole('button', { name, exact: true }).focus();
    await page.keyboard.press('Enter');
    await rest(page);
  };
  for (const [scope, from, to, words] of [
    [CROSSING, 'Create the request', 'Copy the link', 'Terms fixed'],
    [QUOTE, 'Pay from shielded ZEC', 'Copy the receipt link', 'Sent'],
  ] as const) {
    await press(scope, from);
    see(`"${from}" becomes "${to}", and the focus is on it`, await on(), to);
    const said = page.locator('[aria-live]').getByText(words, { exact: true });
    await comes(said);
    see(`"${words}" is said once`, await said.count(), 1);
  }

  const changing = '[data-part^="Sheet"]';
  await press(changing, 'Change the view');
  see('a view that has to be read next takes the focus', await on(), 'Compare the amount with the window of Noir Wallet, then approve there. This text took the focus when it came.');
  see('and shows no ring, because it is no control', await page.evaluate(() => document.activeElement && getComputedStyle(document.activeElement).outlineStyle), 'none');
  await press(changing, 'Not now');
  see('a view that goes hands the focus to the one that comes', await on(), 'You need');

  await press('[data-part=Copy]', 'Copy where the browser refuses');
  see('a refused copy: the whole text is chosen, to copy it by hand', await page.evaluate(() => (document.activeElement as HTMLTextAreaElement).value === getSelection()?.toString()), true);
  await page.keyboard.press('Tab');
  const next = await on();
  // The whole page is rendered again, as a page that counts seconds is every second.
  await page.getByRole('button', { name: 'With the band of a simulation' }).evaluate((el: HTMLElement) => el.click());
  await page.locator('.frame-band').waitFor();
  see('and it lets the focus go', [next, await on()], ['Check again', 'Check again']);
  see('no problem on the page', problems, []);
  await page.context().close();
}

// ---- One press ----

async function once(open: Open): Promise<void> {
  const { page } = await open(KIT);
  const running = page.locator('.sheet', { has: page.getByRole('heading', { name: 'While they run' }) });
  const next = running.getByRole('button');
  const count = (): Promise<string> => running.locator('.sheet-head .mark-word').innerText();
  see('before', await count(), '1 of 3');
  await next.dblclick();
  see('a double click is one press', await count(), '2 of 3');
  await next.focus();
  await page.keyboard.down('Enter');
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  see('and so is a key that is held', await count(), '3 of 3');
  await page.keyboard.press('Enter');
  see('the next press counts', await count(), '0 of 3');
  await page.context().close();
}

// ---- A browser without anchors ----

async function older(open: Open, width: number): Promise<void> {
  const { page } = await open(KIT, viewOf(width));
  await page.evaluate(() => {
    const strip = (within: { cssRules: CSSRuleList; deleteRule(index: number): void }): void => {
      for (let i = within.cssRules.length - 1; i >= 0; i--) {
        const rule = within.cssRules[i];
        if (rule instanceof CSSSupportsRule && /position-area|anchor/.test(rule.conditionText)) within.deleteRule(i);
        else if (rule instanceof CSSGroupingRule || rule instanceof CSSStyleRule) strip(rule);
      }
    };
    for (const sheet of document.styleSheets) strip(sheet);
  });
  await page.locator('#pay .address').first().click();
  const middle = await page.locator('.slip:popover-open').evaluate((el) => {
    const { left, right, top, bottom } = el.getBoundingClientRect();
    return [left - (document.documentElement.clientWidth - right), top - (window.innerHeight - bottom)].map((d) => Math.abs(d) < 2);
  });
  see(`${width}: the slip stands in the middle`, middle, [true, true]);
  await page.context().close();
}

// ---- Typing ----

async function typing(open: Open): Promise<void> {
  const { page } = await open(KIT, PHONE);
  const amount = page.locator(`${CROSSING} .field[data-kind=amount] input`);
  const typed = async (text: string): Promise<string> => {
    await amount.fill('');
    await amount.focus();
    await page.keyboard.type(text);
    return amount.inputValue();
  };
  see('on a computer a comma stays, and is refused: it can part the thousands', await typed('1,5'), '1,5');
  const devtools = await page.context().newCDPSession(page);
  await devtools.send('Emulation.setTouchEmulationEnabled', { enabled: true });
  see('on a phone', await page.evaluate(() => matchMedia('(pointer: coarse)').matches), true);
  see('the comma of its keypad is a point', await typed('48,50'), '48.50');
  await amount.fill('4850');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.type(',7');
  see('also in the middle, and the caret stays behind it', await amount.inputValue(), '48.750');
  see('a second one stays a comma', await typed('1,000,5'), '1.000,5');
  await amount.fill('');
  await page.evaluate(() => document.execCommand('insertText', false, '1,000'));
  see('and so does one that comes with a whole text', await amount.inputValue(), '1,000');
  await devtools.send('Emulation.setTouchEmulationEnabled', { enabled: false });

  await typed('0');
  await page.keyboard.press('Tab');
  see('a field that is left says what is wrong', await page.locator(`${CROSSING} .field-problem`).allInnerTexts(), ['Type an amount above zero.']);
  await typed('48.50');
  const fix = page.locator(CROSSING).getByRole('button', { name: 'Create the request' });
  const { x = 0, y = 0, width = 0, height = 0 } = (await fix.boundingBox()) ?? {};
  await page.mouse.move(x + width / 2, y + 0.7 * height);
  await page.mouse.down();
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  // Pressed it is a little smaller, and begins less than half a pixel lower.
  see('the button that is pressed next does not move away under the pointer', Math.abs(((await fix.boundingBox())?.y ?? 0) - y) < 0.5, true);
  await page.mouse.up();
  await comes(page.locator(CROSSING).getByText('Terms fixed'));
  see('and the press arrives', await fix.count(), 0);
  await page.context().close();
}

// ---- Targets ----

async function targets(open: Open, width: number): Promise<void> {
  const { page } = await open(KIT, viewOf(width));
  // From the middle of everything that is pressed: how far a press still reaches it, up and down, left and right.
  const small = await page.evaluate(() => {
    const pressed = [...document.querySelectorAll<HTMLElement>('a[href], button, input, textarea, summary')].filter((el) => el.checkVisibility({ visibilityProperty: true }) && !el.matches('.skip'));
    return pressed.flatMap((el) => {
      el.scrollIntoView({ block: 'center' });
      const { left, top, width: w, height: h } = el.getBoundingClientRect();
      const reach = (dx: number, dy: number): number => {
        for (let n = 1; n < 44; n++) {
          const at = document.elementFromPoint(left + w / 2 + n * dx, top + h / 2 + n * dy);
          const label = at?.closest('label');
          if (!at || !(el.contains(at) || label?.contains(el) || label?.getAttribute('for') === el.id)) return n - 1;
        }
        return 44;
      };
      const [wide, high] = [reach(-1, 0) + reach(1, 0) + 1, reach(0, -1) + reach(0, 1) + 1];
      return Math.min(wide, high) < 44 ? [`${el.closest('[data-part]')?.getAttribute('data-part') ?? ''}: ${el.textContent?.slice(0, 30) || el.tagName} ${wide} x ${high}`] : [];
    });
  });
  see(`${width}: everything that is pressed is 44 pixels high and wide`, small, []);
  await page.context().close();
}

// ---- Motion ----

/** Presses a button and says what began to move: the property or the name, how long it waits and how long it takes. What
 *  looks after a quarter of its time as it did before or as it will after does not move but jumps. Visibility always does,
 *  together with the opacity. */
const movedBy = (page: Page, scope: string, name: string): Promise<string[]> =>
  page.evaluate(
    async ([where, words]) => {
      const button = [...document.querySelectorAll<HTMLElement>(`${where} button`)].find((b) => b.textContent?.startsWith(words as string));
      if (!button) throw new Error(`no button ${words}`);
      button.click();
      // React renders after the event.
      await new Promise((done) => setTimeout(done));
      const all = document.getAnimations().filter((a) => a.playState === 'running' && a.effect?.getTiming().iterations !== Infinity);
      const said = all.map((a) => {
        const effect = a.effect as KeyframeEffect;
        const { delay = 0, duration } = effect.getTiming();
        const moved = [...new Set(effect.getKeyframes().flatMap(Object.keys))].filter((key) => !['offset', 'computedOffset', 'easing', 'composite', 'visibility'].includes(key)) as 'opacity'[];
        a.pause();
        const [before, quarter, after] = [0, 0.25, 1].map((part) => {
          a.currentTime = delay + part * Number(duration);
          const style = getComputedStyle(effect.target as Element, effect.pseudoElement);
          return moved.map((key) => style[key]);
        });
        a.currentTime = 0;
        a.play();
        const jumps = quarter?.some((value, i) => value === before?.[i] || value === after?.[i]);
        return `${(a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty} ${Math.round(delay)}+${duration}${jumps ? ' jumps' : ''}`;
      });
      return [...new Set(said)].sort();
    },
    [scope, name],
  );

async function motion(open: Open): Promise<void> {
  const { page } = await open(KIT);
  // An animation that holds its end keeps a layer of its own, and the browser smooths the text of such a layer in another way.
  const left = (): Promise<number> => page.evaluate(() => document.getAnimations().filter((a) => a.effect?.getTiming().iterations !== Infinity).length);
  see('nothing moves on a page that has just loaded', await left(), 0);
  const boxes = ['opacity 0+160', 'visibility 0+160'];
  see('the crossing: two strokes of 240 ms, 80 apart, then the words', await movedBy(page, CROSSING, 'Create the request'), ['appear 400+160', 'draw 0+240', 'draw 320+240', ...boxes]);
  await rest(page);
  see('and again on a sheet that is crossed', await movedBy(page, CROSSING, 'Play the crossing'), ['appear 400+160', 'draw 0+240', 'draw 320+240']);
  await rest(page);
  see('no animation is left on the sheet', await left(), 0);
  const weight = (part: string): Promise<string> => page.locator(`${PAYMENT} ${part}`).last().evaluate((el) => getComputedStyle(el).fontWeight);
  see('what is not public yet is written lighter than what is', [await weight('.fact-when'), await weight('.fact-is')], ['400', '500']);
  see('going public: 240 ms, and the value comes when the words before it have gone', await movedBy(page, PAYMENT, 'One step further'), ['opacity 0+80', 'opacity 320+160', 'transform 0+240', 'visibility 0+80']);
  await page.waitForTimeout(700);
  see('the points are gone when the type stands there', await page.locator('.gather').count(), 0);
  // Pressed and counted in the page: the points are there for a short time only, and a slow machine would come too late.
  const gathering = page.locator(PAYMENT).getByRole('button', { name: 'One step further' }).evaluate(async (el) => {
    (el as HTMLElement).click();
    await new Promise((done) => setTimeout(done));
    return document.querySelectorAll('.gather').length;
  });
  see('and they gather once over each fact that has just become public', await gathering, 1);
  await rest(page);
  await page.waitForTimeout(700);
  see('another body: 80 ms out, 160 ms in', await movedBy(page, QUOTE, 'Pay from'), ['appear 80+160', 'vanish 0+80']);
  await rest(page);
  see('and the old body is gone, also every animation', [await page.locator(`${QUOTE} .body-view:not([inert])`).count(), await left()], [1, 0]);
  const button = page.getByRole('button', { name: 'Create the request' }).last();
  await button.hover();
  await page.mouse.down();
  await rest(page);
  see('a pressed button is a little smaller', await button.evaluate((el) => getComputedStyle(el).transform), 'matrix(0.98, 0, 0, 0.98, 0, 0)');
  await page.mouse.up();
  await page.context().close();

  const { page: still } = await open(KIT, { ...DESKTOP, reducedMotion: true });
  const running = (): Promise<number> => still.evaluate(() => document.getAnimations().length);
  see('reduced motion: nothing moves, also no mark', await running(), 0);
  see('reduced motion: the terms are crossed at once', [await movedBy(still, CROSSING, 'Create the request'), await still.locator(`${CROSSING} .crossing > *`).evaluateAll((all) => all.map((el) => [getComputedStyle(el).clipPath, getComputedStyle(el).opacity].join(' ')))], [[], ['none 1', 'none 1', 'none 1']]);
  const facts = still.locator(`${PAYMENT} .fact-is`);
  see('reduced motion: a fact is public at once', [await movedBy(still, PAYMENT, 'One step further'), await facts.evaluateAll((all) => all.map((el) => `${getComputedStyle(el).opacity} ${getComputedStyle(el).transform === 'none' ? 'in' : 'over'} its place`))], [[], ['1 in its place', '1 in its place', '1 in its place', '0 in its place']]);
  see('reduced motion: no points', await still.locator('.gather').count(), 0);
  see('reduced motion: another body stands there at once', [await movedBy(still, QUOTE, 'Pay from'), await still.locator(`${QUOTE} .body-view:not([inert])`).count()], [[], 1]);
  await still.context().close();
}

// ---- Every width, and large text ----

const sideways = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    if (document.documentElement.scrollWidth <= width) return [];
    const cut = (el: Element): boolean => el.parentElement !== null && (getComputedStyle(el.parentElement).overflowX !== 'visible' || cut(el.parentElement));
    const out = [...document.querySelectorAll('body *')].filter((el) => el.checkVisibility() && el.getBoundingClientRect().right > width + 0.5 && !cut(el));
    return [`${document.documentElement.scrollWidth} instead of ${width}`, ...out.slice(0, 8).map((el) => `${el.closest('[data-part], [id]')?.getAttribute('data-part') ?? el.closest('[id]')?.id}: ${el.tagName} ${el.getAttribute('class')} "${el.textContent?.slice(0, 20)}" ends at ${Math.round(el.getBoundingClientRect().right)}`)];
  });

/** Lines of two texts that stand on each other. */
const collisions = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const lines: { node: Node; r: DOMRect }[] = [];
    /** What is left of a line inside everything around it that cuts. */
    const seen = (r: DOMRect, el: Element | null): DOMRect => {
      if (!el) return r;
      const by = getComputedStyle(el).overflowY === 'visible' ? null : el.getBoundingClientRect();
      const [top, bottom] = by ? [Math.max(r.top, by.top), Math.min(r.bottom, by.bottom)] : [r.top, r.bottom];
      return seen(new DOMRect(r.left, top, r.width, Math.max(0, bottom - top)), el.parentElement);
    };
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const el = node.parentElement;
      if (!el || !node.textContent?.trim() || el.closest('.sr-only, .skip') || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      for (const line of range.getClientRects()) {
        const r = seen(line, el);
        if (r.width > 1 && r.height > 1) lines.push({ node, r });
      }
    }
    lines.sort((a, b) => a.r.top - b.r.top);
    // The tall boxes of large type may touch. More than a third of a line is a collision.
    return lines.flatMap((a, i) => {
      const found: string[] = [];
      for (let k = i + 1; k < lines.length; k++) {
        const b = lines[k] as (typeof lines)[number];
        const most = Math.min(a.r.height, b.r.height) / 3;
        if (b.r.top > a.r.bottom - most) break;
        const [wide, high] = [Math.min(a.r.right, b.r.right) - Math.max(a.r.left, b.r.left), Math.min(a.r.bottom, b.r.bottom) - b.r.top];
        if (a.node !== b.node && wide > 2 && high > most) found.push(`"${a.node.textContent?.slice(0, 24)}" and "${b.node.textContent?.slice(0, 24)}"`);
      }
      return found;
    });
  });

/** Texts that are cut at a side, stand outside the surface they are written on, or touch a stroke. */
const outside = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const found: string[] = [];
    const strokes = new Map<Element, { x: number; y: number; to: number }>();
    for (const face of document.querySelectorAll('.face')) {
      const line = face.querySelector<SVGLineElement>('.crossing line');
      const matrix = line?.getScreenCTM();
      if (!line || !matrix) continue;
      const [a, b] = [line.x1, line.x2].map((x, i) => new DOMPoint(x.baseVal.value, [line.y1, line.y2][i]?.baseVal.value).matrixTransform(matrix)) as [DOMPoint, DOMPoint];
      strokes.set(face, { x: a.x, y: a.y, to: (b.x - a.x) / (a.y - b.y) });
    }
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const el = node.parentElement;
      if (!el || !node.textContent?.trim() || el.closest('.sr-only, .skip, svg') || !el.checkVisibility({ opacityProperty: true, visibilityProperty: true })) continue;
      const range = document.createRange();
      range.selectNodeContents(node);
      const lines = [...range.getClientRects()].filter((r) => r.width > 0);
      const [left, right] = [Math.min(...lines.map((r) => r.left)), Math.max(...lines.map((r) => r.right))];
      const say = (what: string): void => void found.push(`"${node?.textContent?.trim().slice(0, 24)}" ${what}`);
      for (let box: Element | null = el; box; box = box.parentElement) {
        const { overflowX, backgroundColor } = getComputedStyle(box);
        const b = box.getBoundingClientRect();
        if ((overflowX !== 'visible' || backgroundColor !== 'rgba(0, 0, 0, 0)') && (right > b.right + 1 || left < b.left - 1)) say(`leaves ${box.className || box.tagName}`);
      }
      const stroke = strokes.get(el.closest('.face') ?? el);
      const top = el.closest('.face')?.querySelector('.crossing')?.getBoundingClientRect().top ?? 0;
      if (stroke && lines.some((r) => r.bottom > top && r.right > stroke.x + stroke.to * (stroke.y - r.bottom))) say('touches a stroke');
    }
    return found;
  });

async function narrow(open: Open): Promise<void> {
  const { page } = await open(KIT, { width: 320, height: 640 });
  /** What is out of its place at any width. The first findings of each. */
  const everywhere = async (): Promise<string[]> => {
    const all: string[] = [];
    for (let width = 320; width <= 1440; width += 40) {
      await page.setViewportSize({ width, height: 640 });
      all.push(...[...(await sideways(page)), ...(await outside(page)), ...(await collisions(page))].slice(0, 5).map((f) => `${width}: ${f}`));
    }
    return all;
  };
  see('from 320 to 1440, in steps of 40: nothing scrolls sideways, is cut, or stands on another text or a stroke', await everywhere(), []);
  await press(page, 'Create the request');
  await press(page, 'Pay from shielded ZEC');
  await press(page, 'Copy where the browser refuses');
  await rest(page);
  see('nor with fixed terms, steps and a refused copy', await everywhere(), []);
  await page.context().close();
  for (const width of [390, 768, 1440]) {
    const { page: large } = await open(KIT, viewOf(width));
    const devtools = await large.context().newCDPSession(large);
    await devtools.send('Page.setFontSizes', { fontSizes: { standard: 32, fixed: 26 } });
    see(`${width}: the text is twice as large`, await large.evaluate(() => getComputedStyle(document.body).fontSize), '32px');
    see(`${width}: and nothing scrolls sideways`, await sideways(large), []);
    see(`${width}: and no text is cut, or stands on another or on a stroke`, [...(await outside(large)), ...(await collisions(large))], []);
    await large.context().close();
  }
}

// ---- Places ----

async function places(open: Open): Promise<void> {
  const { page } = await open(KIT);
  /** Of every match: left, upper, right and lower edge. */
  const edges = (selector: string): Promise<number[][]> => page.locator(selector).evaluateAll((all) => all.map((el) => el.getBoundingClientRect()).map((r) => [r.left, r.top, r.right, r.bottom].map((v) => Math.round(v * 10) / 10)));
  // From "t1bpkH…mucu, once sent" to "Maybe public already" to the address: no word that a fact has on its way is higher.
  // Nor is a time with its year, which fits in one line of some cells and not of others.
  const uneven: string[] = [];
  for (let width = 340; width <= 1440; width += 20) {
    await page.setViewportSize({ width, height: 900 });
    const bands = await page.evaluate(() => [...document.querySelectorAll('.band-facts')].map((band) => [...new Set([...band.querySelectorAll('dd')].map((dd) => Math.round(dd.getBoundingClientRect().height)))]));
    uneven.push(...bands.filter((heights) => heights.length > 1).map((heights) => `${width}: ${heights.join(' and ')}`));
  }
  see('every fact of a band has the same room, whatever stands there', uneven, []);

  const wide = await page.locator('.beside p, .notice p, .step-note, .action-note, .reason, .tick').evaluateAll((all) => all.filter((el) => el.checkVisibility() && el.getBoundingClientRect().width > 512).map((el) => el.textContent));
  see('no sentence is wider than the measure of a text', wide, []);

  const [logo = []] = await edges('.logo');
  const [links = []] = await edges('.frame-links');
  see('the logo ends with its name', (logo[2] ?? 0) - (logo[0] ?? 0) < 140 && (links[0] ?? 0) - (logo[2] ?? 0) >= 32, true);

  const [says = [], box = []] = await edges('[data-part^="Field"] > div > :last-child :is(p, .field-box)');
  see('a field without a sheet starts with the text above it', box[0], says[0]);

  const beside = async (): Promise<boolean[]> => {
    const [text = [], sheet = []] = await edges('.beside > *');
    return [(text[0] ?? 0) < (sheet[0] ?? 0), (text[1] ?? 0) <= (sheet[1] ?? 0)];
  };
  see('Beside: the text at the left, the sheet at the right', await beside(), [true, true]);
  await page.setViewportSize({ width: 390, height: 844 });
  see('and in a narrow window the sheet first', await beside(), [false, false]);

  await page.setViewportSize({ width: 320, height: 640 });
  const heads = await page.locator('.sheet-head').evaluateAll((all) => all.filter((el) => el.childElementCount === 2 && (el.children[1]?.getBoundingClientRect().top ?? 0) > (el.children[0]?.getBoundingClientRect().top ?? 0) + 12).map((el) => (el as HTMLElement).innerText));
  see('320: the state of a sheet stands in the first line of its head', heads, []);
  await page.context().close();
}

// ---- Paper ----

async function paper(open: Open): Promise<void> {
  const { page } = await open(KIT);
  await press(page, 'With the band of a simulation');
  // Chrome prints empty pages when the edge of a page runs through the strokes. At these heights one would.
  for (const height of [840, 1100, 1240]) {
    const pdf = await page.pdf({ width: '794px', height: `${height}px` });
    see(`there is text on pages of ${height} pixels`, pdf.includes('/Type /Font'), true);
  }
  await page.setViewportSize({ width: 794, height: 1123 });
  await page.emulateMedia({ media: 'print' });
  const seen = await page.evaluate(() => {
    const shown = (el: Element): boolean => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
    const texts = [...document.querySelectorAll<HTMLElement>('body *')].filter((el) => shown(el) && !el.closest('.sr-only, .skip, svg') && [...el.childNodes].some((n) => n instanceof Text && n.data.trim()));
    // Without the grounds of a printer: every text stands on white. A bar that holds a place has no words to read.
    // What a hollow amount is read by is its line.
    const colourOf = (el: Element): string => {
      const style = getComputedStyle(el);
      return parseFloat(style.webkitTextStrokeWidth) > 0 ? style.webkitTextStrokeColor : style.color;
    };
    const light = (colour: string): number => Math.max(...(colour.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number));
    return {
      many: texts.length > 300,
      pale: [...new Set(texts.filter((el) => light(colourOf(el)) > 110 && !el.closest('.holding, .bg-ink, .bg-gold')).map((el) => `${el.className} ${el.textContent?.slice(0, 30)}`))],
      buttons: [...document.querySelectorAll('.button')].filter(shown).length,
      short: texts.filter((el) => el.matches('.address')).length,
      bare: [...document.querySelectorAll('.row')].filter((row) => shown(row) && !row.querySelector('svg, input, textarea') && !texts.some((el) => row.contains(el))).map((row) => row.outerHTML.slice(0, 80)),
      lost: [...document.querySelectorAll('.action-note')].filter((note) => note.textContent && !shown(note) && !note.parentElement?.querySelector('.reason')).map((note) => note.textContent),
      band: (document.querySelector('#receipt .band-facts') as HTMLElement).innerText.replace(/\s+/g, ' '),
      // Also not in the words of a check: on paper nobody can press on an id to see all of it.
      cut: (document.querySelector('#receipt') as HTMLElement).innerText.match(/\S+…\S*/g) ?? [],
    };
  });
  see('every text is dark enough on white, no address is short, and with the buttons go only the rows that hold nothing else', seen, {
    many: true,
    pale: [],
    buttons: 0,
    short: 0,
    bare: [],
    lost: [],
    band: 'Time, ZEC sent 0.0692 ZEC 3 Jan 2027, 10:33 UTC Refund address t1bpkHzBePzSganNdCbJqWE6tzqyeN7mucu USDT arrived 48.50 USDT 3 Jan 2027, 10:42 UTC Payee 0xb0Ea289C81Dd4037Fb63Fd89324d11491297829d',
    cut: [],
  });
  see('and nothing leaves the paper', [...(await sideways(page)), ...(await collisions(page))], []);
  // As on /r: the band of a simulation, the head, the receipt, the foot. The margins are those that Chrome gives by itself.
  await page.evaluate(() => {
    const receipt = document.querySelector('#receipt') as Element;
    for (const el of document.querySelectorAll('main *')) if (!el.contains(receipt) && !receipt.contains(el)) el.remove();
  });
  const receipt = await page.pdf({ format: 'A4', margin: { top: '1cm', right: '1cm', bottom: '1cm', left: '1cm' } });
  see('a receipt is one page A4', receipt.toString('latin1').match(/\/Type \/Page\b/g)?.length, 1);
  await page.context().close();
}

// ---- What must not move ----

type Places = Record<string, [left: number, top: number, right: number, bottom: number]>;
/** Where every text of a part of the page stands, by its words and its place in the tree. The words between the strokes
 *  lean: the corners of their box say nothing about where they stand. */
const texts = (page: Page, scope: string): Promise<Places> =>
  page.evaluate((where) => {
    const found: Places = {};
    const root = document.querySelector(where);
    if (!root) throw new Error(`no ${where}`);
    const placeOf = (node: Node): string => (node === root || !node.parentNode ? '' : `${placeOf(node.parentNode)}.${[...node.parentNode.childNodes].indexOf(node as ChildNode)}`);
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walk.nextNode(); node; node = walk.nextNode()) {
      const words = node.textContent?.trim();
      const range = document.createRange();
      range.selectNodeContents(node);
      const r = range.getBoundingClientRect();
      if (words && r.width > 0 && !(node.parentNode instanceof SVGElement)) found[`${words} ${placeOf(node)}`] = [r.left + scrollX, r.top + scrollY, r.right + scrollX, r.bottom + scrollY];
    }
    return found;
  }, scope);
/** The texts that stand in both and have moved by more than half a pixel. In a line a longer word may push the next one. */
const moved = (before: Places, after: Places, inLine: boolean): string[] =>
  Object.entries(before).flatMap(([name, was]) => {
    const is = after[name];
    const far = is && Math.max(...was.map((v, i) => (inLine && i % 2 === 0 ? 0 : Math.abs(v - (is[i] as number)))));
    return far && far > 0.5 ? [`${name}: ${was.map(Math.round)} to ${is.map(Math.round)}`] : [];
  });

async function steady(open: Open, width: number): Promise<void> {
  const { page } = await open(KIT, viewOf(width));
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  const holds = async (what: string, scope: string, act: () => Promise<unknown>, inLine = false): Promise<void> => {
    const before = await texts(page, scope);
    await act();
    await rest(page);
    const after = await texts(page, scope);
    see(`${width}: ${what} (${Object.keys(before).filter((n) => n in after).length} texts of ${Object.keys(before).length} are still there)`, moved(before, after, inLine), []);
  };
  /** Only where its text stands: the field of a moment has the button of its calendar beside that. */
  const picture = async (of: Locator): Promise<Buffer> => {
    const clip = await of.locator('.field-text').evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      const { left, top, width: wide, height } = range.getBoundingClientRect();
      return { x: left + scrollX, y: top + scrollY, width: wide, height };
    });
    return page.screenshot({ clip, fullPage: true, animations: 'disabled' });
  };
  const field = (kind: string): Locator => page.locator(`${CROSSING} .field[data-kind=${kind}]`);

  // The number and its unit stand in one line, and whatever is typed the button under them stays.
  const amount = field('amount').getByRole('textbox');
  const fix = page.locator(CROSSING).getByRole('button', { name: 'Create the request' });
  const line = async (value: string): Promise<{ beside: boolean; y: number }> => {
    await amount.fill(value);
    const [number, unit, button] = [await amount.boundingBox(), await field('amount').locator('.amount-unit > :first-child').boundingBox(), await fix.boundingBox()];
    if (!number || !unit || !button) throw new Error('no amount');
    return { beside: unit.x >= number.x + number.width && unit.y < number.y + number.height, y: button.y };
  };
  const { y } = await line(AMOUNT);
  const out: string[] = [];
  for (const value of ['5', '48.5', '500.00', '99.9999', '499.9999', '99.999999', '499.999999']) {
    const now = await line(value);
    if (!now.beside || Math.abs(now.y - y) > 0.5) out.push(`${value}: ${now.y - y}`);
  }
  see(`${width}: an amount of any length stands in one line with its unit, and the button under it stays`, out, []);
  // Safari writes no input in a line lower than its font asks for, and the text of an amount stands in such a line.
  const higher = await page.addStyleTag({ content: '.field-input { line-height: 2 }' });
  see(`${width}: and an input that takes a higher line than its text makes the place no higher`, Math.abs((await line(AMOUNT)).y - y) < 0.5, true);
  await higher.evaluate((el) => (el as Element).remove());
  await field('text').getByRole('textbox').fill(MIXED);
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());

  const kinds = ['text', 'amount', 'address', 'moment'];
  const pictures = async (): Promise<Buffer[]> => {
    const all: Buffer[] = [];
    for (const kind of kinds) all.push(await picture(field(kind)));
    return all;
  };
  // The plane of a field goes when the terms are fixed. Here only the text is compared.
  await page.addStyleTag({ content: '.field-box::before { visibility: hidden }' });
  const typed = await pictures();
  await holds('fixing the terms moves nothing on the sheet', `${CROSSING} .sheet`, () => press(page, 'Create the request'));
  await page.mouse.move(0, 0);
  see(`${width}: and the typed text is the fixed text, pixel by pixel, also one that runs in both directions`, (await pictures()).map((after, i) => after.equals(typed[i] as Buffer)), [true, true, true, true]);
  await holds('the quote becomes the steps, and the rows around them stay, also in the band', QUOTE, () => press(page, 'Pay from shielded ZEC'));
  for (const word of ['Seen on Zcash', 'Converting', 'Arrived', 'Settled']) await holds(`the payment goes on: ${word}`, QUOTE, () => press(page, 'One step further'));
  await holds('values arrive in the place that was held for them', '[data-part="Holding"]', () => press(page, 'The values arrive'));
  for (const view of ['a wallet', 'steps', 'a quote']) await holds(`a body with room for its highest view shows ${view}`, '[data-part^="Sheet"]', () => press(page, 'Change the view'));
  for (const n of [2, 3]) await holds(`answer ${n} of 3 arrives`, '[data-part="Checks"]', () => press(page, 'The next answer'), true);
  const again = page.locator('[data-part="Copy"]').getByRole('button', { name: 'Check again' });
  const stands = (): Promise<number[]> => again.evaluate((el) => [el.getBoundingClientRect().left, el.getBoundingClientRect().top + scrollY]);
  const at = await stands();
  await press(page, 'Copy where the browser refuses');
  see(`${width}: a refused copy stands under all buttons of its row, and the one beside it stays`, [await page.locator('.by-hand').count(), await stands()], [1, at]);
  await holds('buttons are no longer busy', '[data-part="Button"]', () => press(page, 'End the wait'));
  await holds('a text is copied', '[data-part="Copy"]', () => page.locator('[data-part="Copy"] button').first().click());
  see(`${width}: and the button says so`, await page.locator('[data-part="Copy"] button').first().innerText(), 'Copied');
  await page.context().close();
}

async function fonts(open: Open, width: number): Promise<void> {
  const { page } = await open(KIT, viewOf(width));
  let arrive = (): void => {};
  const there = new Promise<void>((done) => (arrive = done));
  await page.route('**/*.woff2', (route) => there.then(() => route.continue()));
  await page.addInitScript(() => {
    const shifts: number[] = [];
    Object.assign(window, { shifts });
    new PerformanceObserver((list) => shifts.push(...list.getEntries().map((e) => (e as PerformanceEntry & { value: number }).value))).observe({ type: 'layout-shift', buffered: true });
  });
  await page.reload({ waitUntil: 'commit' });
  await page.locator('[data-part="Strokes"]').waitFor();
  const has = (): Promise<boolean> => page.evaluate(() => [...document.fonts].some((f) => f.family.includes('Host Grotesk') && !f.family.includes(' on ') && f.status === 'loaded'));
  see(`${width}: the page stands there without its fonts`, await has(), false);
  const before = await texts(page, 'main');
  const height = (): Promise<number> => page.evaluate(() => document.documentElement.scrollHeight);
  const wasHigh = await height();
  arrive();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  see(`${width}: then they arrive`, await has(), true);
  const after = await texts(page, 'main');
  /** How far the edge of a text moves: 0 left, 1 upper, 2 right, 3 lower. */
  const by = (name: string, edge: number): number => (after[name]?.[edge] ?? 0) - (before[name]?.[edge] ?? 0);
  const names = Object.keys(before);
  const most = (edge: number): string => Math.max(...names.map((n) => Math.abs(by(n, edge)))).toFixed(1);
  // No font of another design breaks every text at the same word. Here it is one text in a hundred at the most.
  const broken = names.filter((n) => Math.abs(by(n, 3) - by(n, 1)) > 0.5);
  const shift = await page.evaluate(() => (window as unknown as { shifts: number[] }).shifts.reduce((sum, s) => sum + s, 0));
  console.log(`       ${names.length} texts; furthest: left edge ${most(0)}, upper edge ${most(1)}, right edge ${most(2)} pixels; shift ${shift.toFixed(5)}`);
  for (const n of broken) console.log(`       breaks at another word: ${n}`);
  see(`${width}: hardly a text breaks at another word`, broken.length <= names.length / 100, true);
  if (broken.length === 0) {
    see(`${width}: no line moves up or down`, names.filter((n) => Math.abs(by(n, 1)) > 0.5).map((n) => `${n}: ${by(n, 1).toFixed(2)}`), []);
    see(`${width}: the page is as high as before`, await height(), wasHigh);
  }
  see(`${width}: the browser counts a shift of less than a thousandth`, shift < 0.001, true);
  await page.context().close();
}

// ---- Classes ----

async function classes(open: Open): Promise<void> {
  const { page } = await open(KIT);
  const lost = await page.evaluate(() => {
    const known = new Set<string>();
    const read = (rules: CSSRuleList): void => {
      for (const rule of rules) {
        if (rule instanceof CSSStyleRule) for (const [, name = ''] of rule.selectorText.matchAll(/\.((?:\\.|[\w-])+)/g)) known.add(name.replace(/\\(.)/g, '$1'));
        if ('cssRules' in rule) read(rule.cssRules as CSSRuleList);
      }
    };
    for (const sheet of document.styleSheets) read(sheet.cssRules);
    return [...new Set([...document.querySelectorAll('[class]')].flatMap((el) => [...el.classList]))].filter((c) => !known.has(c));
  });
  see('every class on the page has a rule', lost, []);
  await page.context().close();
}

// ---- Both grounds ----

/** The lightest against the darkest pixel of a picture. */
const contrastIn = (page: Page, png: Buffer): Promise<number> =>
  page.evaluate(async (data) => {
    const picture = await createImageBitmap(new Blob([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], { type: 'image/png' }));
    const canvas = new OffscreenCanvas(picture.width, picture.height).getContext('2d') as OffscreenCanvasRenderingContext2D;
    canvas.drawImage(picture, 0, 0);
    const { data: bytes } = canvas.getImageData(0, 0, picture.width, picture.height);
    const part = (v = 0): number => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
    let [dark, bright] = [1, 0];
    for (let i = 0; i < bytes.length; i += 4) {
      const light = 0.2126 * part(bytes[i]) + 0.7152 * part(bytes[i + 1]) + 0.0722 * part(bytes[i + 2]);
      [dark, bright] = [Math.min(dark, light), Math.max(bright, light)];
    }
    return (bright + 0.05) / (dark + 0.05);
  }, png.toString('base64'));

async function grounds(open: Open, width: number): Promise<void> {
  const { page, problems } = await open(KIT, { ...viewOf(width), reducedMotion: true });
  const PANELS = ['dark', 'clear'] as const;
  const style = (selector: string, name: string, pseudo?: string): Promise<string> => page.locator(selector).first().evaluate((el, [key, of]) => getComputedStyle(el, of || null).getPropertyValue(key as string), [name, pseudo ?? '']);
  const VALUES = { dark: ['rgb(11, 11, 9)', 'rgb(244, 242, 234)', 'rgb(170, 167, 156)'], clear: ['rgb(244, 242, 234)', 'rgb(11, 11, 9)', 'rgb(91, 88, 77)'] } as const;
  const other = { dark: 'clear', clear: 'dark' } as const;
  for (const whole of PANELS) {
    if (whole === 'clear') await press(page, 'The whole page in the clear');
    see(`${width}: ${whole}: the page has its plane and its text`, [await style('html', 'background-color'), await style('body', 'color')], VALUES[whole].slice(0, 2));
    for (const ground of PANELS) {
      const own = `#grounds > div > [data-ground=${ground}]`;
      see(`${width}: in it a ${ground} part, and in that one the other, keep theirs: as a plane, as text and as a class`, [await style(own, 'background-color'), await style(own, 'color'), await style(`${own} h3`, 'color')], [...VALUES[ground]]);
      const inner = `${own} [data-ground=${other[ground]}]`;
      see(`${width}: the inner one too`, [await style(inner, 'background-color'), await style(inner, 'color'), await style(`${inner} p`, 'color')], [...VALUES[other[ground]]]);
      see(`${width}: and what is made of colours`, await style(`${inner} .button[data-kind=gold]`, 'border-top-color'), ground === 'dark' ? 'rgb(11, 11, 9)' : 'rgba(0, 0, 0, 0)');
      see(`${width}: a camera reads dark on ivory`, [await style(`${own} .scan-tile`, 'fill'), await style(`${own} .scan-dark`, 'fill')], ['rgb(244, 242, 234)', 'rgb(11, 11, 9)']);
      see(`${width}: a chosen text is the other way round`, [await style(`${own} h3`, 'background-color', '::selection'), await style(`${own} h3`, 'color', '::selection')], [VALUES[ground][1], VALUES[ground][0]]);
      await page.locator(`${own} .button[data-kind=outline]`).first().focus();
      see(`${width}: the ring of the focus is the ink of its ground`, await style(`${own} .button[data-kind=outline]`, 'outline-color'), VALUES[ground][1]);
    }
  }
  await page.mouse.move(0, 0);
  see(`${width}: axe finds nothing in the clear`, await findings(page), []);
  see(`${width}: and every button can be read there`, await faint(page), []);
  see(`${width}: nothing scrolls sideways`, await sideways(page), []);
  // The words of this button are a difference to what is behind them, which axe cannot know. Read from the picture itself.
  const time = page.locator('#grounds .watch-time');
  for (const under of width >= 1248 ? ['the button', 'the slab'] : []) {
    const drawn = await time.evaluateAll((all) => all.length);
    for (let at = 0; at < drawn; at++) {
      if (under === 'the slab') await time.nth(at).hover();
      const seen = await contrastIn(page, await time.nth(at).screenshot());
      see(`${width}: ${PANELS[at]}: the length of the film can be read on ${under} (${seen.toFixed(1)})`, seen >= 4.5, true);
    }
  }
  await page.mouse.move(0, 0);
  await page.emulateMedia({ media: 'print' });
  see(`${width}: on paper both grounds are white with black text`, await page.locator('#grounds > div > [data-ground]').evaluateAll((all) => all.map((el) => [getComputedStyle(el).getPropertyValue('--color-ground'), getComputedStyle(el).color])), [['white', 'rgb(0, 0, 0)'], ['white', 'rgb(0, 0, 0)']]);
  see(`${width}: no problem on the page`, problems, []);
  await page.context().close();
  if (width < 960) return;

  const { page: moving } = await open(KIT);
  const line = (): Promise<string> => moving.locator('.frame-links a:not([aria-current])').first().evaluate((el) => getComputedStyle(el, '::after').transform);
  see('the line under a link of the head is not there', await line(), 'matrix(0, 0, 0, 1, 0, 0)');
  await moving.locator('.frame-links a:not([aria-current])').first().hover();
  await rest(moving);
  see('and is drawn under a pointer', await line(), 'none');
  await moving.context().close();
}

// ---- The run ----

const ALL = [390, 768, 1440];
const PARTS: Record<string, { widths?: number[]; run: (open: Open, width: number) => Promise<void> }> = {
  axe: { widths: ALL, run: axe },
  keyboard: { run: keyboard },
  focus: { run: focus },
  once: { run: once },
  older: { widths: ALL, run: older },
  typing: { run: typing },
  targets: { widths: [390, 1440], run: targets },
  motion: { run: motion },
  narrow: { run: narrow },
  places: { run: places },
  paper: { run: paper },
  fonts: { widths: ALL, run: fonts },
  steady: { widths: ALL, run: steady },
  classes: { run: classes },
  grounds: { widths: ALL, run: grounds },
};
const [only, ...asked] = process.argv.slice(2);
if (only && !PARTS[only]) throw new Error(`no part ${only}. There are ${Object.keys(PARTS).join(', ')}.`);
const site = await devSite();
try {
  await inChrome(site, async (open) => {
    for (const [name, part] of Object.entries(PARTS)) {
      if (only && only !== name) continue;
      console.log(name);
      for (const width of asked.length ? asked.map(Number) : (part.widths ?? [DESKTOP.width])) await part.run(open, width);
    }
  });
} finally {
  await site.close();
}
console.log(wrong === 0 ? 'The kit holds.' : `${wrong} things are wrong.`);
process.exitCode = wrong === 0 ? 0 : 1;
