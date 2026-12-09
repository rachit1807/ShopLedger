import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

function offlineShell() {
  return {
    name: 'shopledger-offline-shell',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      const assets = Object.keys(bundle).sort()
      const publicFiles = ['manifest.webmanifest', 'icon.svg', 'icon-180.png', 'icon-192.png', 'icon-512.png']
      const files = [...new Set(['index.html', ...publicFiles, ...assets])]
      const hash = createHash('sha256')
      for (const name of publicFiles) hash.update(readFileSync(new URL(`./public/${name}`, import.meta.url)))
      for (const name of assets) {
        const entry = bundle[name]
        hash.update(name).update(entry.type === 'asset' ? entry.source : entry.code)
      }
      this.emitFile({
        type: 'asset',
        fileName: 'sw.js',
        source: `
const CACHE = 'shopledger-shell-${hash.digest('hex').slice(0, 16)}'
const SCOPE = self.registration.scope
const INDEX = new URL('index.html', SCOPE).href
const FILES = ${JSON.stringify(files)}.map(file => new URL(file, SCOPE).href)
self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(
    FILES.map(url => new Request(url, { cache: 'reload' }))
  )).then(() => self.skipWaiting()))
})
self.addEventListener('activate', event => {
  event.waitUntil(Promise.all([
    self.clients.claim(),
    caches.keys().then(names => Promise.all(names
      .filter(name => name.startsWith('shopledger-shell-') && name !== CACHE)
      .map(name => caches.delete(name))))
  ]))
})
self.addEventListener('fetch', event => {
  const { request } = event
  if (request.method !== 'GET' || !request.url.startsWith(SCOPE)) return
  if (request.mode === 'navigate' || FILES.includes(request.url)) {
    const key = request.mode === 'navigate' ? INDEX : request.url
    event.respondWith(caches.open(CACHE).then(async cache =>
      await cache.match(key) ?? fetch(request)))
  }
})
`,
      })
    },
  }
}

export default defineConfig({ plugins: [react(), offlineShell()], base: './' })
