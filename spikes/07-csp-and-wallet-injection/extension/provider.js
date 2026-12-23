// Page world, declared in the manifest: the way Noir Wallet 2.3.0 places its provider.
;(() => {
  let next = 0
  const waiting = new Map()
  window.addEventListener('message', (event) => {
    if (event.source !== window || event.data?.from !== 'probe-bridge') return
    waiting.get(event.data.id)?.(event.data.answer)
    waiting.delete(event.data.id)
  })
  window.probeWallet = {
    request: (method) =>
      new Promise((resolve) => {
        const id = ++next
        waiting.set(id, resolve)
        window.postMessage({ from: 'probe-page', id, method }, window.location.origin)
      }),
  }
  window.dispatchEvent(new Event('probewallet#initialized'))
})()
