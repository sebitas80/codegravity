import host from './workerHost.ts?worker&url'

/**
 * The document reader makes workers whose code is in memory (`blob:`), and they load more code, also from memory. On
 * Linux, WebKit refuses that second step in an app served from `tauri://`, unless the worker came from a file of the
 * app: so there, and on macOS, which has the same engine, it does.
 */
if (location.protocol === 'tauri:') {
  const Plain = window.Worker
  window.Worker = new Proxy(Plain, {
    construct(target, [url, options]: [string | URL, WorkerOptions?]) {
      if (options?.type !== 'module' || !String(url).startsWith('blob:')) return new target(url, options)
      const worker = new Plain(host, { type: 'module', name: options.name })
      worker.postMessage(String(url))
      return worker
    }
  })
}
