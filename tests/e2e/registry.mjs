// A registry of extensions like Open VSX, made here from what each suite writes.
import http from 'http'
import JSZip from 'jszip'

/** `packages`: { id: { manifest, files, slow } }; a slow one takes that many milliseconds to download. */
export async function openRegistry(packages) {
  const vsix = {}
  for (const [id, { manifest, files }] of Object.entries(packages)) {
    const zip = new JSZip()
    zip.file('extension/package.json', JSON.stringify(manifest))
    for (const [name, text] of Object.entries(files)) zip.file('extension/' + name, text)
    vsix[id] = await zip.generateAsync({ type: 'nodebuffer' })
  }
  const registry = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${registry.address().port}`, { pathname, searchParams } = new URL(req.url, base)
    const json = value => res.end(JSON.stringify(value))
    const entry = id => { const [namespace, name] = id.split('.'), m = packages[id].manifest; return { namespace, name, displayName: m.displayName, version: m.version, downloadCount: 5, url: `${base}/${namespace}/${name}`, files: { download: `${base}/vsix/${id}`, manifest: `${base}/${namespace}/${name}/1.0.0/file/package.json` } } }
    if (pathname === '/-/search') return json({ extensions: Object.keys(packages).filter(id => searchParams.get('category') !== 'Themes' || !packages[id].manifest.main).map(entry) })
    const [, a, b, , , last] = pathname.split('/')
    if (a === 'vsix') {
      const data = vsix[b], { slow = 0 } = packages[b]
      res.setHeader('content-length', data.length)
      if (!slow) return res.end(data)
      for (let i = 0; i < 10; i++) setTimeout(() => { const part = data.subarray(Math.floor(data.length * i / 10), Math.floor(data.length * (i + 1) / 10)); i === 9 ? res.end(part) : res.write(part) }, slow * i / 10)
      return
    }
    if (!packages[`${a}.${b}`]) { res.statusCode = 404; return res.end() }
    json(last === 'package.json' ? packages[`${a}.${b}`].manifest : entry(`${a}.${b}`))
  })
  await new Promise(done => registry.listen(0, '127.0.0.1', done))
  process.env.CODEGRAVITY_REGISTRY = `http://127.0.0.1:${registry.address().port}`
  return registry
}
