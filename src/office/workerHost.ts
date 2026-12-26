// Runs in a worker made from a file of the app, and becomes the one whose code comes in the first message.
// See moduleWorkers.ts.
const early: MessageEvent[] = []
const wait = (event: MessageEvent) => { early.push(event); event.stopImmediatePropagation() }

self.addEventListener('message', event => {
  self.addEventListener('message', wait)
  import(/* @vite-ignore */ event.data as string).then(() => {
    self.removeEventListener('message', wait)
    for (const { data, ports } of early) self.dispatchEvent(new MessageEvent('message', { data, ports: [...ports] }))
  }, (error: unknown) => setTimeout(() => { throw error }))
}, { once: true })
