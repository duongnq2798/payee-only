import { randomBytes } from 'node:crypto';
import { homedir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { describe, expect, test } from 'vitest';
import { readSite } from '../../scripts/built.ts';
import { RULES, placesOf } from '../../scripts/check-dist.ts';
import { headersFile } from '../../scripts/policy.ts';
import { inFolder, smallSite, type Files } from './folder.ts';

type RuleName = keyof typeof RULES;

/** What every rule says about a folder. The small site needs none of the exceptions, so what is said about those is left out. */
const said = (files: Files): Promise<Array<[RuleName, string]>> =>
  inFolder(files, (folder) => {
    const site = readSite(folder);
    return (Object.keys(RULES) as RuleName[]).flatMap((name) => RULES[name](site).map((text): [RuleName, string] => [name, text])).filter(([, text]) => !text.includes('exception'));
  });

const small = smallSite();
const text = (name: string): string => String(small[name]);
/** The small site with one file changed. */
const changed = (name: string, change: (text: string) => string): Files => {
  const after = change(text(name));
  expect(after, `nothing was changed in ${name}`).not.toBe(text(name));
  return { ...small, [name]: after };
};
const without = (name: string): Files => Object.fromEntries(Object.entries(small).filter(([n]) => n !== name));
const root = (html: string) => (page: string): string => page.replace('</main>', `${html}</main>`);
const head = (html: string) => (page: string): string => page.replace('</head>', `${html}\n</head>`);
const POLICY = /<meta http-equiv[^>]*>/;
/** JavaScript of about this many bytes that does not get smaller when it is compressed. */
const noise = (bytes: number): string => `export const n = "${randomBytes(bytes).toString('base64')}";`;

test('the small site keeps every rule', async () => expect(await said(small)).toEqual([]));

/** One folder for every way to break a rule: the rule that has to speak, the folder, and what it has to say. */
const BROKEN: Array<[what: string, rule: RuleName, files: Files, says: string]> = [
  ['a page without its document', 'pages', without('demo/r.html'), '/demo/r.html is missing.'],
  ['a document with another title', 'pages', changed('pay.html', (t) => t.replace('<title>Pay a request', '<title>Pay')), '/pay.html has the title "Pay · Payee Only", src/pages.ts says "Pay a request · Payee Only".'],
  ['a document that is no page', 'pages', { ...small, 'old/pay.html': '<!doctype html><title>Pay</title>' }, '/old/pay.html is no page of src/pages.ts.'],

  ['a session that a browser may translate', 'translation', changed('pay.html', (t) => t.replace('<html lang="en" translate="no">', '<html lang="en">')), '/pay.html can be translated'],
  ['a session that Firefox may translate', 'translation', changed('demo/r.html', (t) => t.replace(/(<div id="root".*?) translate="no"/, '$1')), '/demo/r.html can be translated'],
  ['terms that nobody can translate', 'translation', changed('terms.html', (t) => t.replace('<html lang="en">', '<html lang="en" translate="no">')), '/terms.html forbids its translation'],

  ['a document that allows more', 'policy', changed('new.html', (t) => t.replace("script-src 'self'", "script-src 'self' 'unsafe-inline'")), '/new.html has another content security policy than policyOf gives it'],
  ['a document without a policy', 'policy', changed('terms.html', (t) => t.replace(POLICY, '')), '/terms.html has another content security policy than policyOf gives it (none)'],
  ['a document with a second policy', 'policy', changed('new.html', head('<meta http-equiv="Content-Security-Policy" content="default-src \'self\'">')), '/new.html has another content security policy than policyOf gives it'],
  ['a policy in a comment', 'policy', changed('r.html', (t) => t.replace(POLICY, '<!-- $& -->')), '/r.html has another content security policy than policyOf gives it (none)'],
  ['a policy in a template', 'policy', changed('r.html', (t) => t.replace(POLICY, '<template>$&</template>')), '/r.html does not begin with its content security policy'],
  ['a policy for browsers without scripts', 'policy', changed('r.html', (t) => t.replace(POLICY, '<noscript>$&</noscript>')), '/r.html does not begin with its content security policy'],
  ['a policy below a text', 'policy', changed('r.html', (t) => t.replace(POLICY, 'Payee Only $&')), '/r.html does not begin with its content security policy'],
  ['a policy below a file', 'policy', changed('r.html', (t) => t.replace(/(<meta http-equiv[^>]*>\n)([^]*?)(<\/head>)/, '$2$1$3')), '/r.html does not begin with its content security policy'],
  ['a host that sends another policy', 'policy', changed('_headers', (t) => t.replace("/demo/pay\n  Content-Security-Policy: default-src 'none'", '/demo/pay\n  Content-Security-Policy: default-src *')), '_headers says "  Content-Security-Policy: default-src *;'],
  ['a host that takes the policy back', 'policy', changed('_headers', (t) => `${t}\n/*\n  ! Content-Security-Policy\n`), '_headers says "/*" in line'],
  ['a host that sends no headers', 'policy', without('_headers'), '_headers says "" in line 1, where headersFile writes "/*".'],

  ['a file for shops that was changed', 'checkout', { ...small, 'checkout/payee-only-button.js': 'export {};' }, '/checkout/payee-only-button.js is not the file that packages/checkout has built.'],
  ['a file for shops that is missing', 'checkout', without('checkout/payee-only-server.js'), '/checkout/payee-only-server.js is not the file that packages/checkout has built.'],
  ['one more file for shops', 'checkout', { ...small, 'checkout/other.js': 'export {};' }, '/checkout/other.js is no file for shops.'],
  ['a page for shops with an old checksum', 'checkout', changed('shops.html', (t) => t.replace(/<p>[0-9a-f]{64}<\/p>/, '')), '/shops.html does not name the checksum of /checkout/payee-only-button.js.'],

  ['a clear page that calls itself dark', 'ground', changed('r.html', (t) => t.replace(' data-ground="clear"', '')), '/r.html stands on another ground than src/pages.ts says: dark'],
  ['a clear page whose browser is told of a dark one', 'ground', changed('live.html', (t) => t.replace(/(name="color-scheme" content=")\w+/, '$1dark')), '/live.html stands on another ground than src/pages.ts says'],
  ['a class that lost its rule', 'classes', changed('shops.html', root('<ol class="lost-part"><li>x</li></ol>')), '/shops.html has the class lost-part, which no style sheet of it knows.'],
  ['too many styles', 'styles', changed('assets/app.css', (t) => `${t}p{content:"${noise(25_000)}"}`), '/new loads 2'],
  ['the styles of the landing page on another page', 'styles', changed('assets/app.css', (t) => `${t}.walk{display:grid}`), '/new loads the styles of .walk, which only the landing page shows.'],

  ['the work of others without its licence', 'notices', without('third-party.txt'), '/third-party.txt does not name react, viem, Host Grotesk, JetBrains Mono.'],
  ['one package without its licence', 'notices', changed('third-party.txt', (t) => t.replace('viem 2', '')), '/third-party.txt does not name viem.'],

  ['an inline script', 'inline', changed('index.html', root('<script>go()</script>')), '/index.html holds an inline script'],
  ['a script with a file and code of its own', 'inline', changed('index.html', root('<script src="/assets/index.js">go()</script>')), '/index.html holds an inline script'],
  ['an inline style element', 'inline', changed('index.html', root('<style>p{color:red}</style>')), '/index.html holds an inline style element'],
  ['one more rule in the style that the policy allows', 'inline', changed('pay.html', (t) => t.replace('<style>', '<style>p{color:red}')), '/pay.html holds an inline style element'],
  ['a style attribute', 'inline', changed('demo/new.html', root('<p style="color:red">x</p>')), '/demo/new.html holds the attribute style on <p>'],
  ['a style attribute behind an apostrophe', 'inline', changed('demo/new.html', root("<p title=it's style=color:red>x</p>")), '/demo/new.html holds the attribute style on <p>'],
  ['a handler as an attribute', 'inline', changed('pay.html', root('<button onclick="go()">x</button>')), '/pay.html holds the attribute onclick on <button>'],
  ['a handler that nobody has to press', 'inline', changed('pay.html', root('<svg/onload=go()></svg>')), '/pay.html holds the attribute onload on <svg>'],
  ['a handler in a picture', 'inline', { ...small, 'mark.svg': '<svg xmlns="http://www.w3.org/2000/svg"><animate onbegin="go()"/></svg>' }, '/mark.svg holds the attribute onbegin on <animate>'],
  ['a script in a picture', 'inline', { ...small, 'mark.svg': '<svg xmlns="http://www.w3.org/2000/svg"><script>go()</script></svg>' }, '/mark.svg holds an inline script'],
  ['a picture of another host', 'inline', changed('index.html', root('<img src="https://example.com/a.png">')), '/index.html holds the address https://example.com/a.png on <img>'],
  ['a picture of another host, without a scheme', 'inline', changed('index.html', root('<img src="//example.com/a.png">')), '/index.html holds the address //example.com/a.png on <img>'],
  ['a larger picture of another host', 'inline', changed('index.html', root('<img src="/favicon.svg" srcset="/favicon.svg 1x, https://example.com/b.png 2x">')), '/index.html holds the address https://example.com/b.png on <img>'],
  ['a poster of another host', 'inline', changed('index.html', root('<video poster="https://example.com/c.png"></video>')), '/index.html holds the address https://example.com/c.png on <video>'],
  ['a page of another host in a frame', 'inline', changed('index.html', root('<iframe src="https://example.com/"></iframe>')), '/index.html holds the address https://example.com/ on <iframe>'],
  ['a form for another host', 'inline', changed('index.html', root('<form action="https://example.com/"></form>')), '/index.html holds the address https://example.com/ on <form>'],
  ['a style sheet of another host', 'inline', changed('index.html', head('<link rel="stylesheet" href="https://example.com/a.css">')), '/index.html holds the address https://example.com/a.css on <link>'],
  ['a style sheet of another host in a style sheet', 'inline', changed('assets/app.css', (t) => `@import "https://example.com/a.css";${t}`), '/assets/app.css loads https://example.com/a.css, which the policy refuses.'],
  ['a picture in place of its address', 'inline', changed('assets/app.css', (t) => `${t}select{background:url("data:image/svg+xml,%3Csvg/%3E")}`), '/assets/app.css loads data:image/svg+xml,%3Csvg/%3E, which the policy refuses.'],
  ['an address that is code', 'inline', changed('pay.html', root('<a href="javascript:go()">x</a>')), '/pay.html holds the address javascript:go() on <a>'],
  ['an address that is code, written as no eye sees it', 'inline', changed('pay.html', root('<a href=" jav&#97;&#x73;cr\tipt:go()">x</a>')), '/pay.html holds the address  javascr\tipt:go() on <a>'],

  ['a link to a page that is not there', 'links', changed('index.html', root('<a href="/prices?a=1#b">x</a>')), '/index.html leads to /prices, which is not there.'],
  ['a link that is relative by mistake', 'links', changed('demo/pay.html', root('<a href="terms">x</a>')), '/demo/pay.html leads to /demo/terms, which is not there.'],
  ['a link to a place that is not there', 'links', changed('index.html', root('<a href="/terms#fees">x</a>')), '/index.html leads to /terms#fees, which is not there.'],
  ['a link in a script to a page that is not there', 'links', changed('assets/r.js', (t) => `${t}link({ href: "/requets" });`), '/assets/r.js leads to /requets, which is not there.'],
  ['a link in a script as the minifier writes it', 'links', changed('assets/r.js', (t) => `${t}link({ href: \`/requets\` });`), '/assets/r.js leads to /requets, which is not there.'],
  ['a picture in a script that is not there', 'links', changed('assets/r.js', (t) => `${t}show({ src: "/lost.png" });`), '/assets/r.js leads to /lost.png, which is not there.'],
  ['a larger picture that is not there', 'links', changed('index.html', root('<img srcset="/lost.png 2x">')), '/index.html leads to /lost.png, which is not there.'],
  ['a poster that is not there', 'links', changed('index.html', root('<video poster="/lost.png"></video>')), '/index.html leads to /lost.png, which is not there.'],
  ['a drawing that is not there', 'links', changed('index.html', root('<svg><use xlink:href="/lost.svg#a"/></svg>')), '/index.html leads to /lost.svg, which is not there.'],
  ['a picture for other sites that is not there', 'links', changed('index.html', head('<meta property="og:image" content="/lost.png">')), '/index.html leads to /lost.png, which is not there.'],
  ['a script that was not built', 'links', without('assets/pay.js'), '/pay.html leads to /assets/pay.js, which is not there.'],
  ['a font that was not built', 'links', without('assets/chivo.woff2'), '/assets/app.css leads to /assets/chivo.woff2, which is not there.'],
  ['a style sheet in a style sheet that was not built', 'links', changed('assets/app.css', (t) => `@import "./lost.css";${t}`), '/assets/app.css leads to /assets/lost.css, which is not there.'],
  ['a module that was not built', 'links', without('assets/shared.js'), '/assets/new.js leads to /assets/shared.js, which is not there.'],
  ['a part for later that was not built', 'links', without('assets/example.js'), '/assets/index.js leads to /assets/example.js, which is not there.'],
  ['a file named in a script', 'links', changed('assets/r.js', (t) => `${t}const f = "/assets/lost.css";`), '/assets/r.js leads to /assets/lost.css, which is not there.'],

  ['too much JavaScript', 'budget', { ...changed('assets/pay.js', (t) => `import "./big.js";${t}`), 'assets/big.js': noise(221_000) }, '/pay loads 22'],
  ['too much JavaScript in the simulation', 'budget', { ...changed('assets/demo-pay.js', (t) => `import "./big.js";${t}`), 'assets/big.js': noise(276_000) }, '/demo/pay loads 27'],
  ['too much on the landing page at once', 'budget', { ...changed('assets/index.js', (t) => `import "./big.js";${t}`), 'assets/big.js': noise(121_000) }, '/ loads 12'],
  ['too much on the landing page later', 'budget', { ...changed('assets/index.js', (t) => `${t}import("./big.js");`), 'assets/big.js': noise(236_000) }, '/ can load 23'],
  ['too much for the payer later', 'budget', { ...changed('assets/pay.js', (t) => `${t}import("./big.js");`), 'assets/big.js': noise(259_000) }, '/pay can load 2'],

  ['React in two files', 'react', changed('assets/example.js', (t) => `${t}const mark = "__reactFiber$";`), 'React is in 2 files (/assets/example.js, /assets/shared.js).'],
  ['a React that this check does not know', 'react', changed('assets/shared.js', (t) => t.replace('__reactFiber$', '__react$')), 'React is in 0 files'],

  ['the wallet adapter on another page', 'adapter', changed('assets/terms.js', (t) => `${t}wait("noirwallet#initialized");`), '/terms can load the wallet adapter.'],
  ['the wallet adapter on another page, later', 'adapter', { ...changed('assets/404.js', (t) => `${t}import("./wallet.js");`), 'assets/wallet.js': 'export const w = `noirwallet#initialized`;' }, '/404 can load the wallet adapter.'],
  ['the wallet adapter on the landing page at once', 'adapter', changed('assets/index.js', (t) => `${t}wait("noirwallet#initialized");`), '/ loads the wallet adapter at once.'],
  ['an adapter that this check does not know', 'adapter', changed('assets/pay.js', (t) => t.replace('noirwallet#initialized', 'noirwallet#ready')), '/pay holds no "noirwallet#initialized"'],

  ['the simulation on a real page', 'simulation', changed('assets/pay.js', (t) => `${t}store("payeeonly.simulated-world.v1");`), '/pay can load the simulation.'],
  ['the simulation on the landing page at once', 'simulation', changed('assets/index.js', (t) => `import "./example.js";${t}`), '/ loads the simulation at once.'],
  ['a simulation that this check does not know', 'simulation', changed('assets/demo-r.js', (t) => t.replace('world.v1', 'world.v2')), '/demo/r holds no "payeeonly.simulated-world.v1"'],

  ['the address of a stranger', 'origins', changed('assets/new.js', (t) => `${t}const u = "Ask https://stats.example.com/a now.";`), 'The JavaScript of /new names https://stats.example.com, which neither its policy nor src/ground/links.ts does.'],
  ['a service on a page that may not ask it', 'origins', changed('assets/404.js', (t) => `${t}const u = \`https://1click.chaindefuser.com/\${wait}\`;`), 'The JavaScript of /404 names https://1click.chaindefuser.com'],
  ['the address of a stranger in a part for later', 'origins', changed('assets/example.js', (t) => `${t}const u = "wss://live.example.com";`), 'The JavaScript of / names wss://live.example.com'],
  ['the address of a stranger in capitals', 'origins', changed('assets/new.js', (t) => `${t}const u = "HTTPS://STATS.example.com/a";`), 'The JavaScript of /new names https://stats.example.com'],
  ['the address of a stranger without a scheme', 'origins', changed('assets/new.js', (t) => `${t}const u = "//stats.example.com/a";`), 'The JavaScript of /new names //stats.example.com'],
  ['the address of a stranger in a pattern', 'origins', changed('assets/new.js', (t) => `${t}const u = /https:\\/\\/stats.example.com/;`), 'The JavaScript of /new names https://stats.example.com'],
  ['the address of a stranger behind a known one', 'origins', changed('assets/new.js', (t) => `${t}const u = "https://bscscan.com@stats.example.com/a";`), 'The JavaScript of /new names https://bscscan.com@stats.example.com'],
  ['another port of a known host', 'origins', changed('assets/new.js', (t) => `${t}const u = "https://bscscan.com:8443/a";`), 'The JavaScript of /new names https://bscscan.com:8443'],
  ['a host that is filled in later', 'origins', changed('assets/new.js', (t) => `${t}const u = \`https://\${wait}/a\`;`), 'The JavaScript of /new names https://, which'],
  ['the address of a stranger on the page with all services', 'origins', changed('assets/terms.js', (t) => `${t}const u = "https://stats.example.com";`), 'The JavaScript of /terms names https://stats.example.com'],

  ['a path of this computer', 'places', changed('assets/app.css', (t) => `${t}/*# sourceMappingURL=${pathToFileURL(fileURLToPath(new URL('../../src/a.map', import.meta.url))).href} */`), '/assets/app.css holds a path of this computer.'],
  ['a path of this computer in a text of a script', 'places', changed('assets/r.js', (t) => `${t}const p = ${JSON.stringify(fileURLToPath(new URL('../../src', import.meta.url)))};`), '/assets/r.js holds a path of this computer.'],
  ['the home folder', 'places', { ...small, 'notes.txt': `see ${homedir().toUpperCase()}` }, '/notes.txt holds a path of this computer.'],

  ['a forbidden word in a document', 'words', changed('index.html', root('<p>Pay Anonymously.</p>')), '/index.html says "Anonymously"'],
  ['a forbidden word in the description of a page', 'words', changed('index.html', head('<meta name="keywords" content="untraceable">')), '/index.html says "untraceable"'],
  ['a forbidden word in a script', 'words', changed('assets/pay.js', (t) => `${t}const w = "A private payment";`), '/assets/pay.js says "private payment"'],
  ['a forbidden word in a style sheet', 'words', changed('assets/app.css', (t) => `${t}p::after{content:"zero-risk"}`), '/assets/app.css says "zero-risk"'],
];

describe('every rule was seen failing', () => {
  test.each(BROKEN)('%s', async (_, rule, files, says) => {
    const found = await said(files);
    expect(found.map(([name, sentence]) => `${name}: ${sentence}`).join('\n')).toContain(`${rule}: ${says}`);
    // The sentence says what helps: it does not end with what is wrong.
    expect(found.find(([name]) => name === rule)?.[1]).toMatch(/[.:)] ?[A-Z_a-z][^]*\.$/);
  });
  test('and no rule is left out here', () => expect(new Set(BROKEN.map(([, rule]) => rule))).toEqual(new Set(Object.keys(RULES))));
});

test.each(['untraceable', 'Guaranteed', 'zero risk', 'production-secure', 'private <em>payment</em>', 'private<!-- --> payment', 'private&nbsp;payment'])('no document may say: %s', async (phrase) => {
  expect(await said(changed('terms.html', root(`<p>It is ${phrase}.</p>`)))).toEqual([['words', expect.stringContaining('/terms.html says "')]]);
});

test.each([
  ['with backslashes', 'C:\\Büro Süd\\web\\src'],
  ['as a text of a script', JSON.stringify('C:\\Büro Süd\\web')],
  ['as a text in a text of a script', JSON.stringify(JSON.stringify('C:\\Büro Süd\\web'))],
  ['with slashes, in small letters', 'c:/büro süd/web/src'],
  ['as the address of a file', pathToFileURL('/Büro Süd/web/a.map').href],
  ['as a part of an address', encodeURIComponent('C:\\Büro Süd\\web')],
  ['as Git Bash writes it', '/c/Büro Süd/web'],
  ['without its drive', '/Büro Süd/web/src'],
])('a path of a computer is found %s', (_, written) => expect(placesOf('C:\\Büro Süd\\web\\')(new Map([['/a.js', Buffer.from(`see ${written}`)]]))).toEqual([expect.stringContaining('/a.js holds a path of this computer.')]));
test('a folder right below the root has a name like any other word', () => {
  expect(placesOf('/root', 'C:\\app')(new Map([['/a.js', Buffer.from('/root/app/a.js')]]))).toEqual([]);
});

test('a page just within its budget is let through', async () => {
  expect(await said({ ...changed('assets/pay.js', (t) => `import "./big.js";${t}`), 'assets/big.js': noise(217_000) })).toEqual([]);
});
test.each([
  ['a link to another site', '<a href="https://bscscan.com/tx/0x">x</a>'],
  ['a link to a place that is there', '<h2 id="fees">x</h2><a href="#fees">x</a><a href="/new#root">x</a><a href="#top">x</a>'],
  ['a link of a request, whose data stands behind #', '<a href="/pay#v1.eyJhIjoxfQ">x</a>'],
  ['a picture of another host that only other sites show', '<meta property="og:image" content="https://example.com/a.png">'],
  ['a comment with code', '<!-- <p style="color:red" onclick="go()">x</p> -->'],
])('%s is let through', async (_, html) => {
  expect(await said(changed('index.html', root(html)))).toEqual([]);
});
test.each([
  ['a link to a place of the page that shows it', 'link({ href: "#amount" });'],
  ['a known host at the end of a sentence', 'say("It stands on https://bscscan.com.");'],
  ['two slashes that begin no address', 'say("//", "// see below", /^\\/\\/$/);'],
])('%s in a script is let through', async (_, code) => {
  expect(await said(changed('assets/r.js', (t) => t + code))).toEqual([]);
});
test('what a library calls a function without a name is no claim, nor is a word that it looks for', async () => {
  expect(await said(changed('assets/r.js', (t) => `${t}const f = "<anonymous>", words = /^(?:alias|anonymous)$/;`))).toEqual([]);
});
test('a site of an older build is noticed by its headers', async () => {
  const older = headersFile().replace('camera=()', 'camera=(self)');
  expect((await said({ ...small, _headers: older })).every(([rule, sentence]) => rule === 'policy' && sentence.includes('Permissions-Policy'))).toBe(true);
});
