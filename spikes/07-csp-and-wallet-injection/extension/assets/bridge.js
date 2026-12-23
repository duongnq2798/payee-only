window.addEventListener('message', (event) => {
  if (event.source !== window || event.data?.from !== 'probe-page') return
  window.postMessage({ from: 'probe-bridge', id: event.data.id, answer: `answer to ${event.data.method}` }, window.location.origin)
})
export {}
