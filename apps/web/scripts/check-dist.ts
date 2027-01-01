// What must be true of the built site (docs/WEB.md section 8). Every rule is a function over the files of a folder and
// returns sentences: what is wrong, where, and what helps. `tsx scripts/check-dist.ts` prints them for dist.
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { linkedOrigins } from '../src/ground/links.ts';
import { PAGES, type PageInfo, type PageName, type ServiceName } from '../src/pages.ts';
import { SERVICES } from '../src/services.ts';
import { addressesIn, addressesOn, fileOf, moduleOf, proseOf, readSite, scriptsOf, sheetsOf, sizesOf, tagsOf, textOf, type Site, type Tag } from './built.ts';
import { checkoutContents, checkoutFiles } from './checkout-files.ts';
import { FADE, GROUNDS, escapeHtml } from './document.ts';
import { NOTICES } from './notices.ts';
import { headersFile, policyOf } from './policy.ts';
import { DIST } from './serve.ts';

export type Rule = (site: Site) => string[];

/** A page without a document is the business of `pages`; the other rules look at those that are there. */
const onEveryPage = (rule: (page: PageInfo, site: Site) => string[]): Rule => (site) => PAGES.filter((page) => site.has(fileOf(page))).flatMap((page) => rule(page, site));
const tagsOn = (site: Site, page: PageInfo): Tag[] => tagsOf(textOf(site, fileOf(page)));

/** Every page of src/pages.ts is there, with its own title, and no document besides them: nothing here would look at its policy. */
export const pages: Rule = (site) => {
  const strangers = [...site.keys()].filter((file) => file.endsWith('.html') && !PAGES.some((page) => fileOf(page) === file));
  return [
    ...PAGES.flatMap((page) => {
      if (!site.has(fileOf(page))) return [`${fileOf(page)} is missing. Every page of src/pages.ts needs its document.`];
      const title = tagsOn(site, page).find((t) => t.name === 'title')?.after;
      return title === escapeHtml(page.title) ? [] : [`${fileOf(page)} has the title "${title ?? ''}", src/pages.ts says "${page.title}".`];
    }),
    ...strangers.map((file) => `${file} is no page of src/pages.ts. Name it there, or leave it out of the site.`),
  ];
};

/** Each page stands on its ground, which it says on <html> and to the browser. */
export const ground: Rule = onEveryPage((page, site) => {
  const tags = tagsOn(site, page);
  const meta = (name: string): string | undefined => tags.find((t) => t.name === 'meta' && t.attributes.get('name') === name)?.attributes.get('content');
  const is = [tags.find((t) => t.name === 'html')?.attributes.get('data-ground') ?? 'dark', meta('color-scheme'), meta('theme-color')];
  const { scheme, colour } = GROUNDS[page.ground];
  const shall = [page.ground, scheme, colour];
  return is.every((one, i) => one === shall[i]) ? [] : [`${fileOf(page)} stands on another ground than src/pages.ts says: ${is.join(', ')} in place of ${shall.join(', ')}. scripts/document.ts writes all three.`];
});

/** Hooks of a script or of a test, with no look of their own. */
const WITHOUT_LOOK: readonly string[] = ['live-bridge'];
/** The names of all classes that the style sheets of a page have a rule for. */
const styledOn = (site: Site, page: PageInfo): Set<string> =>
  new Set([...sheetsOf(site, page).map((file) => textOf(site, file)).join('\n').matchAll(/\.((?:\\[0-9a-f]{1,6} ?|\\.|[\w-])+)/gi)].map(([, name = '']) => name.replace(/\\([0-9a-f]{1,6}) ?|\\(.)/gi, (_, code?: string, sign?: string) => (code ? String.fromCodePoint(parseInt(code, 16)) : (sign ?? '')))));
/** Every class in a document has a rule in a style sheet of its page. One that has lost it leaves a list as plain text. */
export const classes: Rule = onEveryPage((page, site) => {
  const styled = styledOn(site, page);
  const lost = new Set(tagsOn(site, page).flatMap((t) => (t.attributes.get('class') ?? '').replaceAll('&amp;', '&').replaceAll('&gt;', '>').replaceAll('&lt;', '<').split(/\s+/)).filter((name) => name && !styled.has(name) && !WITHOUT_LOOK.includes(name)));
  return [...lost].map((name) => `${fileOf(page)} has the class ${name}, which no style sheet of it knows. Write its rule, or take the class away.`);
});

/** Kilobytes of styles, compressed: what every page shares, and the second sheet of the landing page (src/styles/home.css). */
const STYLES = { shared: 24, index: 33 };
/** The scenes of the landing page, each by a class that only its own style sheet has. */
const OF_LANDING: readonly string[] = ['stage-promise', 'paid', 'cent', 'walk'];
/** No page waits for the styles of the landing page but that page itself. */
export const styles: Rule = onEveryPage((page, site) => {
  const { css } = sizesOf(site, page);
  const most = page.name === 'index' ? STYLES.index : STYLES.shared;
  const styled = page.name === 'index' ? new Set<string>() : styledOn(site, page);
  return [
    ...(css > most ? [`${page.path} loads ${css.toFixed(1)} kB of styles, and ${most} kB is the most. Take out what no page uses.`] : []),
    ...OF_LANDING.filter((name) => styled.has(name)).map((name) => `${page.path} loads the styles of .${name}, which only the landing page shows. Import them in src/styles/home.css.`),
  ];
});

/**
 * A browser changes no text of a page that shows a session, and may translate every other page. The example on / carries
 * the mark itself.
 */
export const translation: Rule = onEveryPage((page, site) => {
  const marked = tagsOn(site, page).filter((t) => (t.name === 'html' || t.attributes.get('id') === 'root') && t.attributes.get('translate') === 'no');
  if (marked.length === (page.live ? 2 : 0)) return [];
  return [page.live ? `${fileOf(page)} can be translated, and then its texts stand still. Put translate="no" on <html> and on #root.` : `${fileOf(page)} forbids its translation, and shows no session. Take translate="no" away.`];
});

const isPolicy = (t: Tag): boolean => t.name === 'meta' && t.attributes.get('http-equiv')?.toLowerCase() === 'content-security-policy';
/** All that may stand above the policy. It holds only what stands below it, and a browser reads none in the body, which a text begins. */
const ABOVE = /^<!doctype html>\s*<html[^>]*>\s*<head>\s*<meta charset="utf-8">\s*(?=<meta http-equiv="content-security-policy")/i;

/** The policy of policyOf stands in the document, above everything it has to hold, and the host sends the same. */
export const policy: Rule = (site) => {
  const inDocuments = onEveryPage((page) => {
    const html = textOf(site, fileOf(page));
    const found = tagsOf(html).filter(isPolicy).map((t) => t.attributes.get('content'));
    if (found.length !== 1 || found[0] !== escapeHtml(policyOf(page))) return [`${fileOf(page)} has another content security policy than policyOf gives it (${found.join(' and ') || 'none'}). scripts/document.ts has to write exactly that one.`];
    return ABOVE.test(html) ? [] : [`${fileOf(page)} does not begin with its content security policy, which holds only what stands below it. Move the policy up to the character set.`];
  });
  const is = textOf(site, '/_headers').split('\n');
  const shall = headersFile().split('\n');
  // Every line counts: one more can take a header back.
  const at = [...is, ...shall].findIndex((_, line) => is[line] !== shall[line]);
  const sent = at < 0 ? [] : [`_headers says "${is[at] ?? ''}" in line ${at + 1}, where headersFile writes "${shall[at] ?? ''}". Write the file with scripts/policy.ts.`];
  return [...inDocuments(site), ...sent];
};

/** An address as a browser reads it that finds it at this place of the site. */
const urlOf = (address: string, from = '/'): URL | null => URL.parse(address, `http://site${from}`);
/** Another host, or the content itself in place of an address. No `'self'` allows it. */
const isForeign = (address: string): boolean => urlOf(address)?.host !== 'site';

/** Nothing stands in a document or in a style sheet that the policy refuses. A file .svg counts as a document: opened by its address it is one, and no policy holds it. */
export const inline: Rule = (site) => {
  const refused = (t: Tag): string[] => {
    const attributes = [...t.attributes.keys()].filter((name) => name === 'style' || name.startsWith('on')).map((name) => `the attribute ${name} on <${t.name}>`);
    const script = t.name === 'script' && (!t.attributes.has('src') || t.after.trim() !== '') ? ['an inline script'] : [];
    const style = t.name === 'style' && t.after !== FADE ? ['an inline style element'] : [];
    // A link may lead to another site, and a picture for other sites is not loaded here.
    const addresses = addressesOn(t).filter((a) => urlOf(a)?.protocol === 'javascript:' || (!['a', 'meta'].includes(t.name) && isForeign(a)));
    return [...attributes, ...script, ...style, ...addresses.map((a) => `the address ${a.slice(0, 40)} on <${t.name}>`)];
  };
  return [...site.keys()].flatMap((file) => {
    if (/\.(html|svg)$/.test(file)) return tagsOf(textOf(site, file)).flatMap(refused).map((what) => `${file} holds ${what}. No document of this site may: use a file, a class or a handler of React.`);
    if (!file.endsWith('.css')) return [];
    return addressesIn(textOf(site, file)).filter(isForeign).map((a) => `${file} loads ${a.slice(0, 40)}, which the policy refuses. Put the picture or the font into a file of this site.`);
  });
};

/** The name of a place in a page. Every page has a top, and the data of a request, which stands behind # as well, has a dot in it. */
const PLACE = /^#(?!top$)([\w-]+)$/;

/** Every address inside the site leads to a file, a page or a place of it. */
export const links: Rule = (site) => {
  const fileAt = (path: string): string | undefined => [path, ...PAGES.filter((page) => page.path === path).map(fileOf)].find((file) => site.has(file));
  /** Where an address leads that stands in this file, when nothing is there. */
  const lost = (address: string, from: string): string[] => {
    const url = urlOf(address, from);
    if (!url) return [address];
    if (url.host !== 'site') return [];
    const file = fileAt(url.pathname);
    if (!file) return [url.pathname];
    const place = PLACE.exec(url.hash)?.[1];
    return !place || tagsOf(textOf(site, file)).some((t) => t.attributes.get('id') === place) ? [] : [url.pathname + url.hash];
  };
  return [...site.keys()].flatMap((file) => {
    const from = PAGES.find((page) => fileOf(page) === file)?.path ?? file;
    const m = file.endsWith('.js') ? moduleOf(site, file) : null;
    // A script stands on several pages: only an address from the root leads to the same place on all of them.
    const inScript = m ? [...m.imports, ...m.later, ...m.texts.filter((t) => /^\/assets\/\S+$/.test(t)), ...m.addresses.filter((a) => a.startsWith('/'))] : [];
    const inDocument = /\.(html|svg)$/.test(file) ? tagsOf(textOf(site, file)).flatMap(addressesOn) : [];
    const inSheet = file.endsWith('.css') ? addressesIn(textOf(site, file)) : [];
    const gone = new Set([...inScript, ...inDocument, ...inSheet].flatMap((address) => lost(address, from)));
    return [...gone].map((a) => `${file} leads to ${a}, which is not there. Correct the address, or build the file.`);
  });
};

/**
 * Kilobytes of JavaScript, compressed (docs/WEB.md section 5): what a page loads by itself, and everything it can load.
 * A simulated page also holds the other side of the simulation (wallet, route, both chains), which no real page loads.
 * The example on / is the whole receipt check, and it is loaded only when somebody presses. /pay loads the same check after the
 * press on "Find the receipt", with a copy of our packages for itself, so that the first load stays small (scripts/build.ts).
 * On 2027-01-01, without the parts of viem that no page uses (scripts/build.ts), / can load 228 kB, /pay 251, /demo/pay 272 and
 * every other page less. /shops holds its text in the document alone, so it loads 73 kB: React, the frame and the film. /demo/shop
 * loads 180 kB, with the button and the reader of the contract, and can load 237: what makes and settles its order comes at the
 * first press.
 */
const OWN_BUDGETS: Partial<Record<PageName, { first: number; all: number }>> = {
  index: { first: 120, all: 233 },
  pay: { first: 220, all: 253 },
  shops: { first: 80, all: 80 },
  'demo/shop': { first: 195, all: 240 },
};
export const budgetOf = (page: PageInfo): { first: number; all: number } => OWN_BUDGETS[page.name] ?? (page.simulated ? { first: 270, all: 275 } : { first: 220, all: 220 });

export const budget: Rule = onEveryPage((page, site) => {
  const size = sizesOf(site, page);
  const most = budgetOf(page);
  const over = (what: string, kB: number, limit: number): string[] => (kB > limit ? [`${page.path} ${what} ${kB.toFixed(1)} kB of JavaScript, and ${limit} kB is the most. Load a part later, or leave something out.`] : []);
  return [...over('loads', size.first, most.first), ...over('can load', size.all, most.all)];
});

/** A text that stands in React and nowhere else: the mark it puts on every element. */
const REACT = '__reactFiber$';

/** Every build of scripts/build.ts shares the file of React. With two of them, everybody who goes from / to another page would load it again. */
export const react: Rule = (site) => {
  const files = [...site.keys()].filter((file) => file.endsWith('.js') && moduleOf(site, file)?.texts.includes(REACT));
  return files.length === 1 ? [] : [`React is in ${files.length} files (${files.join(', ')}). It has to be in one: look at scripts/react-files.ts.`];
};

/** A text that stands in the wallet adapter and nowhere else: the event it waits for. */
const ADAPTER = 'noirwallet#initialized';
/** The same for the simulation: the name of the simulated world in the storage. */
const SIMULATION = 'payeeonly.simulated-world.v1';
const holds = (site: Site, page: PageInfo, text: string, part: 'first' | 'all' = 'all'): boolean => scriptsOf(site, page)[part].some((a) => moduleOf(site, a)?.texts.includes(text));

/**
 * Of the real pages only /pay can load the wallet adapter. The simulation brings it along, because the simulated wallet
 * stands behind the real adapter (packages/session/src/sim/wallets.ts).
 */
export const adapter: Rule = onEveryPage((page, site) => {
  if (page.simulated) return [];
  if (page.name === 'index') return holds(site, page, ADAPTER, 'first') ? ['/ loads the wallet adapter at once. It may come with the simulation only, at the first press.'] : [];
  const found = holds(site, page, ADAPTER);
  if (page.name === 'pay') return found ? [] : [`/pay holds no "${ADAPTER}", the text by which this check knows the wallet adapter. Give scripts/check-dist.ts another one.`];
  return found ? [`${page.path} can load the wallet adapter. Only /pay asks the wallet: take only the ports that the page needs.`] : [];
});

/** Only the simulated pages can load the simulation, and the landing page after the first press. */
export const simulation: Rule = onEveryPage((page, site) => {
  if (page.simulated) return holds(site, page, SIMULATION) ? [] : [`${page.path} holds no "${SIMULATION}", the text by which this check knows the simulation. Give scripts/check-dist.ts another one.`];
  if (page.name === 'index') return holds(site, page, SIMULATION, 'first') ? ['/ loads the simulation at once. Load it with import() at the first press.'] : [];
  return holds(site, page, SIMULATION) ? [`${page.path} can load the simulation. Only the simulated pages may, and the example on /.`] : [];
});

/** Addresses that stand as text in the libraries. No code of the app asks or shows them, and every policy refuses them. */
const LIBRARY_ORIGINS: readonly string[] = [
  // React: the names of XML vocabularies, and the page about its errors.
  'http://www.w3.org',
  'https://react.dev',
  // viem and its parts: pages named in error texts, gateways for pictures of names, and viem's own entry for BNB Chain.
  'https://viem.sh',
  'https://oxlib.sh',
  'https://abitype.dev',
  'https://docs.soliditylang.org',
  'https://4byte.sourcify.dev',
  'https://ipfs.io',
  'https://arweave.net',
  'https://56.rpc.thirdweb.com',
  'https://api.bscscan.com',
  // The wallet adapter: the icon and the home page of Noir Wallet.
  'https://img.rhea.finance',
  'https://zknoir.com',
  // The simulated route, under a name that can belong to no host.
  'https://simulated-route.invalid',
];

/** The simulation answers through the readers of @zecpay/core. They bring the addresses along that they ask by default. */
const WITH_SIMULATION: readonly ServiceName[] = ['bnb', 'route'];

/** A host in a text, with everything that belongs to it: a port, or a name of a user in front of it. Without a scheme it has to have a dot. */
const ORIGIN = /(?:\b(?:https?|wss?):\/\/|(?<![\w:/])\/\/(?=[^\s/]*\.))[^\s/?#\\"'`<>(){}|[\]^$*+,;]*/gi;

/**
 * No address of another host stands in the JavaScript of a page but those it may ask and those the app links to. One that
 * the code puts together from pieces can get past this rule. Then it is the policy of the page that refuses it.
 */
export const origins: Rule = onEveryPage((page, site) => {
  const texts = scriptsOf(site, page).all.flatMap((a) => moduleOf(site, a) ?? []).flatMap((m) => [...m.texts, ...m.patterns]);
  const named = new Set(texts.flatMap((t) => t.match(ORIGIN) ?? []).map((o) => o.toLowerCase().replace(/[.:]$/, '')));
  const pending = holds(site, page, SIMULATION) ? WITH_SIMULATION : [];
  // The terms page prints the table of all services and asks none of them.
  const services = page.name === 'terms' ? Object.values(SERVICES).flat() : [...page.services, ...pending].flatMap((s) => SERVICES[s]);
  const allowed = new Set([...services, ...linkedOrigins(), ...LIBRARY_ORIGINS]);
  return [
    ...[...named].filter((o) => !allowed.has(o)).map((o) => `The JavaScript of ${page.path} names ${o}, which neither its policy nor src/ground/links.ts does. Take it out, or name it there.`),
    ...pending.filter((s) => !SERVICES[s].some((o) => named.has(o))).map((s) => `The JavaScript of ${page.path} is free of the service "${s}". Take that exception out of scripts/check-dist.ts.`),
  ];
});

/** Every tool writes a path in its own way: with one, two or four backslashes, with slashes, or coded as a part of an address. */
const levelled = (text: string): string => text.toLowerCase().replace(/(?:[\\/]|%5c|%2f)+/g, '/');

export const placesOf = (...folders: string[]): Rule => {
  const paths = folders
    .flatMap((folder) => [folder, encodeURI(folder)])
    // The drive has several forms too, and is no part of what gives a computer away.
    .map((path) => levelled(path).replace(/^[a-z]:/, '').replace(/\/$/, ''))
    // A folder like /root or /app is a word that a library may use.
    .filter((path) => path.lastIndexOf('/') > 0);
  return (site) =>
    [...site].filter(([, content]) => paths.some((path) => levelled(content.toString()).includes(path))).map(([file]) => `${file} holds a path of this computer. Find the tool that wrote it there and switch that off.`);
};
/** Nothing in the site tells on which computer it was built: neither the folder of the repository nor the home folder. */
export const places = placesOf(fileURLToPath(new URL('../../..', import.meta.url)), homedir());

/** The words that docs/SPEC.md section 2 forbids in every text for people. */
const FORBIDDEN = /anonym\w*|untrace\w*|guarante\w*|private\s+payment|zero[\s-]+risk|production[\s-]+secure/i;
/** What React and viem call a function and an event without a name. Nobody but a developer sees it. */
const LIBRARY_TEXTS: readonly string[] = ['<anonymous>', ' (<anonymous>)', 'Ambiguous anonymous event log.'];

export const words: Rule = (site) =>
  [...site.keys()].flatMap((file) => {
    if (/\.(woff2|jpg|mp4)$/.test(file)) return [];
    // A document is read twice: as a person reads it, and with the descriptions and names that stand in its tags.
    const texts = file.endsWith('.js') ? (moduleOf(site, file)?.texts ?? []).filter((t) => !LIBRARY_TEXTS.includes(t)) : [textOf(site, file), proseOf(textOf(site, file))];
    const found = new Set(texts.flatMap((t) => FORBIDDEN.exec(t)?.[0] ?? []));
    return [...found].map((word) => `${file} says "${word}", which docs/SPEC.md section 2 forbids. Say what is true instead.`);
  });

/** What a shop downloads is what packages/checkout has built: the page for shops names the checksums of those bytes. */
export const checkout: Rule = (site) => {
  const files = checkoutContents();
  const wrong = [...files].filter(([address, content]) => !site.get(address)?.equals(content)).map(([address]) => `${address} is not the file that packages/checkout has built. Build both again: that package first, then the site.`);
  const strangers = [...site.keys()].filter((file) => file.startsWith('/checkout/') && !files.has(file)).map((file) => `${file} is no file for shops. Name it in scripts/checkout-files.ts, or leave it out of the site.`);
  const page = site.has('/shops.html') ? textOf(site, '/shops.html') : '';
  const unnamed = Object.values(checkoutFiles()).filter((f) => !page.includes(f.sha256)).map((f) => `/shops.html does not name the checksum of ${f.address}. Build the site again.`);
  return [...wrong, ...strangers, ...unnamed];
};

/** Code and fonts of others may be handed on only together with their licences. */
export const notices: Rule = (site) => {
  const text = site.has(NOTICES) ? textOf(site, NOTICES) : '';
  const missing = ['react', 'viem', 'Host Grotesk', 'JetBrains Mono'].filter((name) => !text.includes(`\n${name} `));
  return missing.length === 0 ? [] : [`${NOTICES} does not name ${missing.join(', ')}. Write the file with scripts/notices.ts: the site may not hand on the work of others without its licence.`];
};

export const RULES = { pages, ground, classes, styles, translation, policy, inline, links, budget, react, adapter, simulation, origins, places, words, checkout, notices } satisfies Record<string, Rule>;

export const check = (site: Site): string[] => Object.values(RULES).flatMap((rule) => rule(site));

if (import.meta.main) {
  const problems = check(readSite(DIST));
  for (const p of problems) console.error(p);
  console.log(problems.length === 0 ? `dist keeps all ${Object.keys(RULES).length} rules.` : `dist breaks its rules in ${problems.length} places.`);
  process.exitCode = problems.length === 0 ? 0 : 1;
}
