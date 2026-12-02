import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const dist = join(process.cwd(), 'dist')
const getFile = (name) => {
  const path = join(dist, name)
  assert.ok(existsSync(path), `Falta ${name} en el build PWA`)
  return readFileSync(path)
}

const manifest = JSON.parse(getFile('manifest.webmanifest').toString('utf8'))
assert.equal(manifest.name, 'Dinero Libre')
assert.equal(manifest.lang, 'es')
assert.equal(manifest.display, 'standalone')
assert.equal(manifest.start_url, '/')
assert.equal(manifest.scope, '/')

for (const [src, size, maskable] of [
  ['/pwa-192.png', 192, false],
  ['/pwa-512.png', 512, false],
  ['/pwa-maskable-512.png', 512, true],
]) {
  const item = manifest.icons.find((icon) => icon.src === src)
  assert.ok(item, `Falta el ícono ${src} en el manifiesto`)
  assert.equal(item.type, 'image/png')
  assert.equal(item.sizes, `${size}x${size}`)
  if (maskable) assert.ok(item.purpose?.includes('maskable'))
  const png = getFile(src.slice(1))
  assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `Ícono PNG inválido: ${src}`)
  assert.equal(png.readUInt32BE(16), size, `Ancho incorrecto en ${src}`)
  assert.equal(png.readUInt32BE(20), size, `Alto incorrecto en ${src}`)
}

const index = getFile('index.html').toString('utf8')
assert.match(index, /manifest\.webmanifest/, 'La aplicación no enlaza su manifiesto')
assert.ok(index.includes('Dinero Libre'), 'Falta título del producto')
const worker = getFile('sw.js').toString('utf8')
assert.ok(worker.includes('index.html'), 'El service worker no incluye la shell de la aplicación')
assert.ok(worker.includes('precacheAndRoute') || worker.includes('precache'), 'Falta precache de recursos estáticos')

const viteConfig = readFileSync('vite.config.ts', 'utf8')
assert.match(viteConfig, /registerType:\s*['"]prompt['"]/, 'Actualización automática no permitida: podría perder formularios')
assert.match(viteConfig, /runtimeCaching:\s*\[\s*\]/, 'No almacenar datos financieros en caché en el MVP')
console.log('PWA OK: manifest, íconos, precache, actualización manual y ausencia de caché financiera.')
