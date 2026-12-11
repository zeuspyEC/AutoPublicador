// Trabajo sin conexión: guarda la APP (páginas, código, letras e íconos) para poder abrirla sin señal. Nunca guarda claves
// ni datos de los vehículos: esos los guarda la app en su copia de lectura y su cola (IndexedDB).
//  · Fotos del catálogo al tamaño que se muestran («?lado=»): la copia guardada. El identificador de la foto nunca cambia de
//    contenido, así que no puede quedar vieja. Antes dependían de la caché del sistema, que en la app instalada (WebView)
//    puede ser de solo 20 MB: con 44 MB de fotos, cada vez que se abría la app se volvía a bajar más de la mitad.
//  · Páginas: primero la red (así llegan las actualizaciones); sin señal, la copia guardada.
//  · Archivos con huella en el nombre (assets/…-abc123.js): la copia guardada, porque nunca cambian.
// Cada versión de la app usa su propio almacén (?v=) y al activarse borra los de versiones anteriores.
const VERSION = new URL(self.location.href).searchParams.get('v') || 'sin-version'
const ALMACEN = `ap-app-${VERSION}`
const RAIZ = new URL('./', self.location.href).pathname // /AutoPublicador/
const ALMACEN_FOTOS = 'ap-fotos' // sin versión: publicar una app nueva no obliga a bajar otra vez las fotos
const FOTO = /\/fotos\/[A-Z0-9]{4,10}\/([0-9a-f]{32})\.jpg$/i
const MAX_FOTOS = 1500 // ~4 catálogos como el actual (~200 MB); al pasarse se van las guardadas hace más tiempo
const PAGINAS = ['', 'catalogo/', 'placas/'].map((p) => RAIZ + p)

async function guardarApp() {
  const c = await caches.open(ALMACEN)
  const archivos = new Set([RAIZ + 'favicon.svg', RAIZ + 'icono-192.png', RAIZ + 'manifest.webmanifest'])
  for (const pagina of PAGINAS) {
    try {
      const r = await fetch(pagina, { cache: 'no-cache' })
      if (!r.ok) continue
      const html = await r.clone().text()
      await c.put(pagina, r)
      for (const m of html.matchAll(/(?:src|href)="([^"]+\.(?:js|css|png|svg|webmanifest))"/g)) archivos.add(new URL(m[1], new URL(pagina, self.location.href)).pathname)
    } catch { /* sin red al instalar: se guarda en el próximo uso */ }
  }
  // Todos los archivos de la versión, también los que se cargan recién al usarse (lista generada al compilar)
  try {
    const lista = await (await fetch(RAIZ + 'archivos-app.json', { cache: 'no-cache' })).json()
    for (const a of lista) archivos.add(RAIZ + a)
  } catch { /* versión sin lista: se guardan al usarse */ }
  // Las letras (woff2) van dentro de los CSS
  for (const a of [...archivos].filter((x) => x.endsWith('.css'))) {
    try {
      const css = await (await fetch(a)).text()
      for (const m of css.matchAll(/url\(([^)]+\.woff2)\)/g)) archivos.add(new URL(m[1].replace(/["']/g, ''), new URL(a, self.location.href)).pathname)
    } catch { /* se guardan al usarse */ }
  }
  await Promise.all([...archivos].map((a) => c.add(a).catch(() => {})))
}

self.addEventListener('install', (e) => { e.waitUntil(guardarApp().then(() => self.skipWaiting())) })
// Se conservan esta versión y la ANTERIOR: una pestaña abierta antes de publicar sigue encontrando sus archivos (la
// búsqueda mira todos los almacenes). Las más viejas se borran. El orden se guarda en «ap-app-orden».
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const meta = await caches.open('ap-app-orden')
    const previo = await meta.match('orden').then((r) => (r ? r.json() : [])).catch(() => [])
    const orden = [ALMACEN, ...previo.filter((k) => k !== ALMACEN)].slice(0, 2)
    await meta.put('orden', new Response(JSON.stringify(orden)))
    const ks = await caches.keys()
    await Promise.all(ks.filter((k) => k.startsWith('ap-app-') && k !== 'ap-app-orden' && !orden.includes(k)).map((k) => caches.delete(k)))
    await self.clients.claim()
  })())
})

/** La misma foto y tamaño tienen UNA sola copia: «reintento» solo sirve para volver a pedirla, no es otra foto. */
function claveFoto(url) {
  const u = new URL(url)
  u.searchParams.delete('reintento')
  return u.href
}
let guardadasDesdeRevision = 0
async function guardarFoto(clave, resp) {
  try {
    const c = await caches.open(ALMACEN_FOTOS)
    await c.put(clave, resp) // si se corta a la mitad, put falla y no queda nada a medias
    if (++guardadasDesdeRevision < 50) return
    guardadasDesdeRevision = 0
    const ks = await c.keys() // en el orden en que se guardaron
    await Promise.all(ks.slice(0, Math.max(0, ks.length - MAX_FOTOS)).map((k) => c.delete(k)))
  } catch { /* sin espacio: la foto igual se mostró, solo que no queda guardada */ }
}
async function foto(e) {
  const clave = claveFoto(e.request.url)
  // ignoreVary: el servidor responde «Vary: Origin» y aquí siempre pregunta la misma app
  const guardada = await caches.open(ALMACEN_FOTOS).then((c) => c.match(clave, { ignoreVary: true })).catch(() => undefined)
  if (guardada) return guardada
  const resp = await fetch(e.request)
  if (resp.status === 200 && resp.type !== 'opaque' && (resp.headers.get('Content-Type') ?? '').startsWith('image/')) e.waitUntil(guardarFoto(clave, resp.clone()))
  return resp
}
// La app avisa qué fotos tiene el catálogo: las copias de fotos quitadas de ese servidor se borran
self.addEventListener('message', (e) => {
  const m = e.data
  if (m?.tipo !== 'fotos-vigentes' || !Array.isArray(m.ids) || !m.ids.length) return
  const ids = new Set(m.ids)
  e.waitUntil(caches.open(ALMACEN_FOTOS).then(async (c) => {
    const sobran = (await c.keys()).filter((k) => { const u = new URL(k.url); return u.origin === m.origen && !ids.has(u.pathname.match(FOTO)?.[1]) })
    await Promise.all(sobran.map((k) => c.delete(k)))
  }).catch(() => {}))
})

self.addEventListener('fetch', (e) => {
  const r = e.request
  const url = new URL(r.url)
  if (r.method === 'GET' && r.mode === 'cors' && url.searchParams.has('lado') && FOTO.test(url.pathname)) { e.respondWith(foto(e)); return }
  // Solo la app (mismo origen y dentro de /AutoPublicador/): las consultas, el catálogo y las fotos originales van directo
  if (r.method !== 'GET' || url.origin !== self.location.origin || !url.pathname.startsWith(RAIZ) || url.pathname.endsWith('/sw.js')) return
  if (r.mode === 'navigate') {
    e.respondWith(fetch(r).then((resp) => {
      if (resp.ok) { const copia = resp.clone(); caches.open(ALMACEN).then((c) => c.put(url.pathname, copia)) }
      return resp
    }).catch(async () => {
      // Sin señal: primero la página de ESTA versión (se guardan 2 versiones y la otra podría pedir archivos que esta no tiene)
      const propio = await caches.open(ALMACEN)
      return (await propio.match(url.pathname, { ignoreSearch: true })) || (await propio.match(RAIZ))
        || (await caches.match(url.pathname, { ignoreSearch: true })) || (await caches.match(RAIZ)) || Response.error()
    }))
    return
  }
  e.respondWith(caches.match(url.pathname).then((guardado) => guardado || fetch(r).then((resp) => {
    if (resp.ok && /\/assets\//.test(url.pathname)) { const copia = resp.clone(); caches.open(ALMACEN).then((c) => c.put(url.pathname, copia)) }
    return resp
  })))
})
