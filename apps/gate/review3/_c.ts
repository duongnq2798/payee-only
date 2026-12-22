// REVIEW 3 HELPER (independent verifier of fix round 3). It reuses the helper of review 2 without changing it.
// Everything these scripts drive is SIMULATED: no wallet extension, no key, no real quote, no real transaction.
// No script here writes a file under evidence/ or contracts/: the local write endpoints are answered inside the browser.
import { resolve } from 'node:path';
import { chromium, type Browser, type Page } from 'playwright-core';

export * from '../review2/_b';

/** A private headless Chrome WITH the back/forward cache (Playwright switches it off by default; a real Chrome has it). */
export async function launchWithBfcache(): Promise<Browser> {
  const chrome = resolve(process.env.LOCALAPPDATA ?? '', 'Google/Chrome/Application/chrome.exe');
  return chromium.launch({ executablePath: chrome, headless: true, ignoreDefaultArgs: ['--disable-back-forward-cache'] });
}

export function counter() {
  let bad = 0;
  let notes = 0;
  return {
    /** A result that must hold. */
    check(what: string, ok: boolean, detail = ''): void {
      if (!ok) bad++;
      console.log(`${ok ? 'ok ' : 'BAD'} ${what}${detail ? `: ${detail}` : ''}`);
    },
    /** A fact that is reported, not judged by the script. */
    fact(what: string, detail = ''): void {
      notes++;
      console.log(`FACT ${what}${detail ? `: ${detail}` : ''}`);
    },
    get bad() {
      return bad;
    },
    get notes() {
      return notes;
    },
  };
}

/** Text of the two reason lines of step 5 and of the Pay line, for a report. */
export async function reasons(p: Page): Promise<string> {
  const pick = async (re: RegExp) => ((await p.getByText(re).count()) ? (await p.getByText(re).first().innerText()).replace(/\s+/g, ' ') : '');
  return [await pick(/^Real quote needs:/), await pick(/^Pay is off:/), await pick(/Pre-flight is off:/)].filter(Boolean).join(' || ') || '(no reason line)';
}

/** Press a button although it is disabled: the attribute is removed in the DOM first. Only the inner guards are left. */
export async function forceClick(p: Page, selector: string): Promise<void> {
  await p.evaluate((sel) => {
    const el = document.querySelector(sel) as HTMLButtonElement | null;
    if (!el) throw new Error(`no element ${sel}`);
    el.disabled = false;
    el.removeAttribute('disabled');
  }, selector);
  await p.locator(selector).click({ force: true, timeout: 5000 }).catch(() => {});
}
