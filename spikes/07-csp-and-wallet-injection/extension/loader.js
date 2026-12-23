// Isolated world: the bridge is a module that is imported from the extension, as a bundler for extensions does it.
import(chrome.runtime.getURL('assets/bridge.js'))
// For comparison the same extension also tries the two older ways to reach the page.
addEventListener('DOMContentLoaded', () => {
  const inline = document.createElement('script')
  inline.textContent = 'window.controlInline = true'
  document.documentElement.append(inline)
  const element = document.createElement('script')
  element.src = chrome.runtime.getURL('assets/element.js')
  document.documentElement.append(element)
})
