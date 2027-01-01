// What the button shows comes out of the pay link itself, so it is what the pay page will show. It decides nothing: the pay
// page reads the link again with all rules (packages/core/src/terms.ts), and a link that it would refuse is rarely shown here.

export interface LinkTerms {
  /** "48.50": at least two decimals, never rounded. */
  amount: string;
  /** Milliseconds. */
  expiry: number;
}

const USDT = '0x55d398326f99059fF775485246999027B3197955';

/** Null for everything but a pay link for USDT on BNB Chain, on https or on this computer. */
export function readLink(href: string): LinkTerms | null {
  try {
    const url = new URL(href);
    const local = url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname);
    const blob = /^#v1\.([\w-]{1,2000})$/.exec(url.hash)?.[1];
    if (!(url.protocol === 'https:' || local) || url.username || url.password || url.search || !url.pathname.endsWith('/pay') || !blob) return null;
    const bytes = Uint8Array.from(atob(blob.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    const { c, t, p, a, e, r, s } = JSON.parse(text);
    if (c !== 56 || t !== USDT || ![p, a, r, s].every((v) => typeof v === 'string')) return null;
    if (!/^0x[\da-f]{40}$/i.test(p) || !/^0x[\da-f]{64}$/.test(s) || !/^[1-9]\d{0,77}$/.test(a)) return null;
    if (!Number.isSafeInteger(e) || e < 1 || e > 8.64e12) return null;
    // Any other way to write the same terms is refused by the pay page.
    if (JSON.stringify({ c, t, p, a, e, r, s }) !== text) return null;
    const digits = a.padStart(19, '0');
    return { amount: `${digits.slice(0, -18)}.${digits.slice(-18).replace(/0{1,16}$/, '')}`, expiry: e * 1000 };
  } catch {
    return null;
  }
}

/** "5 Jan 2027, 12:00 UTC", as on the pay page; in the form of `lang` when the shop names a language. */
export function moment(ms: number, lang: string): string {
  const d = new Date(ms);
  if (lang) {
    try {
      return `${new Intl.DateTimeFormat(lang, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(d)} UTC`;
    } catch {
      // Not the name of a language.
    }
  }
  // "Tue, 05 Jan 2027 12:00:00 GMT", the same in every browser.
  const [, date, month, year, time] = d.toUTCString().split(' ');
  return `${Number(date)} ${month} ${year}, ${time!.slice(0, 5)} UTC`;
}
