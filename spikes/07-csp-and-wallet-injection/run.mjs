// Does the content security policy of docs/WEB.md stop a wallet that is injected the way Noir Wallet 2.3.0 is?
// A probe extension (not a wallet) and a local page. Nothing leaves this computer.
// Usage: node spikes/07-csp-and-wallet-injection/run.mjs
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const { chromium } = createRequire(new URL('../../apps/gate/package.json', import.meta.url))('playwright-core')

const STRICT = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self'",
  "font-src 'self'",
  "connect-src 'self' https://1click.chaindefuser.com",
  "base-uri 'none'",
  "form-action 'none'",
].join('; ')

const POLICIES = {
  none: { header: null, meta: null },
  'strict, header and meta': { header: `${STRICT}; frame-ancestors 'none'`, meta: STRICT },
  'strict and trusted types': { header: `${STRICT}; frame-ancestors 'none'; require-trusted-types-for 'script'`, meta: STRICT },
}

const PAGE = (meta) => `<!doctype html><html><head><meta charset="utf-8">${meta ? `<meta http-equiv="Content-Security-Policy" content="${meta}">` : ''}
<title>probe</title><script src="/page.js"></script><script>window.pageInline = true</script></head><body><p>probe</p></body></html>`

// page.js runs before anything else of the page: this is what an app sees when it looks for the wallet.
// The inline script behind it is the control that the policy is in force: a strict policy must stop it.
const PAGE_JS = `
window.result = { providerAtFirstScript: typeof window.probeWallet, violations: [] }
addEventListener('securitypolicyviolation', (e) => window.result.violations.push(e.effectiveDirective + ' ' + (e.blockedURI.startsWith('chrome-extension') ? 'extension url' : e.blockedURI)))
`

const server = createServer((req, res) => {
  const url = new URL(req.url, 'http://localhost')
  if (url.pathname === '/page.js') return res.writeHead(200, { 'content-type': 'text/javascript' }).end(PAGE_JS)
  const policy = POLICIES[url.searchParams.get('policy') ?? '']
  if (!policy) return res.writeHead(404).end()
  res.writeHead(200, { 'content-type': 'text/html', ...(policy.header ? { 'content-security-policy': policy.header } : {}) }).end(PAGE(policy.meta))
})
await new Promise((ready) => server.listen(0, 'localhost', ready))
const origin = `http://localhost:${server.address().port}`
const profile = await mkdtemp(join(tmpdir(), 'csp-probe-'))
const context = await chromium.launchPersistentContext(profile, {
  channel: 'chromium',
  headless: true,
  args: [`--disable-extensions-except=${join(here, 'extension')}`, `--load-extension=${join(here, 'extension')}`],
})
const rows = {}
try {
  for (const name of Object.keys(POLICIES)) {
    const page = await context.newPage()
    await page.goto(`${origin}/?policy=${encodeURIComponent(name)}`)
    await page.waitForTimeout(700)
    rows[name] = await page.evaluate(async () => ({
      providerAtFirstScript: window.result.providerAtFirstScript,
      answer: await Promise.race([
        window.probeWallet?.request('ping') ?? 'no provider',
        new Promise((r) => setTimeout(() => r('no answer after 3 s'), 3000)),
      ]),
      pageInlineScriptRan: window.pageInline === true,
      pageMaySetInnerHtml: (() => { try { document.querySelector('p').innerHTML = '<b>probe</b>'; return true } catch { return false } })(),
      extensionInlineScriptRan: window.controlInline === true,
      extensionScriptElementRan: window.controlElement === true,
      violations: window.result.violations,
    }))
    await page.close()
  }
} finally {
  var version = context.browser()?.version() ?? 'unknown'
  await context.close()
  server.close()
  await rm(profile, { recursive: true, force: true }).catch(() => {})
}
const record = { runAt: new Date().toISOString(), browser: `Chromium ${version}`, policy: STRICT, rows }
await writeFile(join(here, 'result.json'), JSON.stringify(record, null, 2) + '\n')
console.log(JSON.stringify(record, null, 2))
