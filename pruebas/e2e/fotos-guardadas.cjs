// Las fotos del catálogo quedan guardadas en el teléfono y no se quedan rotas tras un corte del servidor (FOT-32, RC-15, RC-16):
//  1) Ya vistas, se ven sin volver a pedirlas, aunque la caché del navegador se vacíe (la de la app instalada es chica).
//  2) Al quitar una foto del catálogo se borra su copia; las demás se conservan.
//  3) Si el servidor se cae mientras cargan y agotan sus reintentos, al volver se piden otra vez solas, sin recargar.
//  4) Quien baja a una hoja recibe primero las fotos que está viendo, no las de todas las hojas anteriores.
//  5-6) Actualizar la app conserva las fotos guardadas; una foto que cambia de verdad se baja y las demás no.
//  7) Si el teléfono no pudo guardar un cambio (sin espacio), se avisa (RC-19).
// Servidor y Chrome de verdad.   node pruebas/e2e/fotos-guardadas.cjs      Necesita la app compilada (npm run build)
const fs = require('fs')
const { servidorLocal, navegador, fotosDistintas, comprobar, todas } = require('./comun.cjs')
const VEHICULOS = 8, FOTOS = 5
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))

;(async () => {
  const s = await servidorLocal(8795, { AP_ACTUALIZAR_DIARIO: '0' })
  const h = { 'X-Clave': s.clave, 'Content-Type': 'application/json', Origin: s.base }
  const { exigir, fallar, terminar } = comprobar('fotos-guardadas', 17)
  const { b, p, errores } = await navegador(s.base + '/AutoPublicador/catalogo/')
  try {
    const placas = Array.from({ length: VEHICULOS }, (_, i) => `TST100${i + 1}`)
    const archivos = await fotosDistintas(p, VEHICULOS * FOTOS)
    for (const [i, placa] of placas.entries()) {
      await fetch(`${s.base}/catalogo/${placa}`, { method: 'PUT', headers: h, body: JSON.stringify({ placa, precio: 1000 + i, agregado: '2026-12-10' }) })
      for (const a of archivos.slice(i * FOTOS, (i + 1) * FOTOS)) await fetch(`${s.base}/fotos/${placa}`, { method: 'POST', headers: { ...h, 'Content-Type': 'image/jpeg' }, body: fs.readFileSync(a) })
    }
    await p.evaluate((x, l) => { localStorage.setItem('ap.servidor', JSON.stringify(x)); localStorage.setItem('ap.catalogo.seleccion', JSON.stringify(l)) }, { url: s.base, clave: s.clave }, placas)
    await p.evaluate(() => navigator.serviceWorker.ready.then(() => true))
    const red = await p.createCDPSession()
    await red.send('Network.enable')
    const total = VEHICULOS * FOTOS
    const vistas = () => p.evaluate(() => [...document.querySelectorAll('.vista-hojas figure img, .vista-hojas .h-foto img')].filter((i) => i.complete && i.naturalWidth > 0).length)
    const seVenTodas = async (ms) => { for (const fin = Date.now() + ms; Date.now() < fin; await dormir(200)) if (await vistas() === total) return true; return false }
    const copias = () => p.evaluate(async () => (await (await caches.open('ap-fotos')).keys()).map((k) => k.url))

    // 1) Guardadas en el teléfono
    await p.reload({ waitUntil: 'networkidle0' })
    exigir(await seVenTodas(60000), `se ven las ${total} fotos de las hojas`)
    await dormir(1000)
    exigir((await copias()).length >= total, 'quedaron guardadas en el teléfono')
    exigir(todas(await copias(), (u) => /[?&]lado=\d+/.test(u) && !/reintento/.test(u)), 'una sola copia por foto y tamaño, sin originales ni reintentos')
    await red.send('Network.clearBrowserCache')
    await s.apagar()
    await p.reload({ waitUntil: 'domcontentloaded' })
    exigir(await seVenTodas(20000), 'con el servidor apagado y la caché del navegador vacía, se ven todas: no se vuelven a pedir')
    await s.arrancar()

    // 2) Foto quitada: su copia se va y las demás siguen
    const quitada = (await (await fetch(`${s.base}/fotos/${placas[0]}`, { headers: h })).json())[2].id
    const antes = new Set((await copias()).map((u) => u.match(/[0-9a-f]{32}/)[0]))
    await fetch(`${s.base}/fotos/${placas[0]}/${quitada}`, { method: 'DELETE', headers: h })
    let quedan = antes
    for (let n = 0; n < 150 && quedan.has(quitada); n++) { await dormir(200); quedan = new Set((await copias()).map((u) => u.match(/[0-9a-f]{32}/)[0])) }
    exigir(antes.has(quitada) && !quedan.has(quitada), 'al quitar una foto del catálogo se borra su copia')
    exigir(quedan.size === antes.size - 1, `las copias de las demás se conservan (${quedan.size} de ${antes.size})`)

    // 3) Corte mientras cargan: más largo que todos los reintentos de cada foto (2 + 4 + 8 s)
    await p.evaluate(() => caches.delete('ap-fotos'))
    await red.send('Network.clearBrowserCache')
    await s.apagar()
    await p.reload({ waitUntil: 'domcontentloaded' })
    await dormir(75000) // los turnos son de a 8: todas agotan sus reintentos
    exigir(await vistas() === 0, 'con el servidor apagado y sin copias, no hay fotos (se comprueba de verdad el corte)')
    const recargas = await p.evaluate(() => { window.sinRecargar = true; return performance.getEntriesByType('navigation').length })
    await s.arrancar()
    let llegaron = 0
    for (let n = 0; n < 225 && llegaron < total - 1; n++) { await dormir(200); llegaron = await vistas() }
    exigir(llegaron === total - 1 && recargas === 1 && await p.evaluate(() => window.sinRecargar === true), `al volver el servidor llegan todas solas, sin recargar (${llegaron} de ${total - 1})`)

    // 4) Con red lenta, quien baja a la última hoja no espera a las anteriores
    await p.evaluate(() => caches.delete('ap-fotos'))
    await red.send('Network.clearBrowserCache')
    await p.evaluateOnNewDocument(() => {
      window.orden = []
      new MutationObserver((l) => { for (const m of l) if (m.target.tagName === 'IMG' && m.target.getAttribute('src') && m.target.closest('.vista-hojas')) { const i = [...document.querySelectorAll('.vista-hojas figure img, .vista-hojas .h-foto img')].indexOf(m.target); if (i >= 0 && !window.orden.includes(i)) window.orden.push(i) } }).observe(document, { subtree: true, attributes: true, attributeFilter: ['src'] })
      const bajar = setInterval(() => { const u = [...document.querySelectorAll('.vista-hojas .hoja')].at(-1); if (u?.querySelector('figure img')) { clearInterval(bajar); u.scrollIntoView() } }, 10)
    })
    await p.reload({ waitUntil: 'networkidle0' })
    exigir(await seVenTodas(30000) || await vistas() === total - 1, 'llegan todas')
    const orden = await p.evaluate(() => window.orden)
    const ultimas = orden.map((x, puesto) => [x, puesto]).filter(([x]) => x >= total - FOTOS).map(([, puesto]) => puesto) // las de la última hoja
    exigir(ultimas.length >= 4 && Math.max(...ultimas.slice(0, 4)) < 24, `las fotos de la hoja que se mira pasan adelante (puestos ${ultimas.join(', ')} de ${orden.length})`)
    // 5) Otra versión de la app: las fotos guardadas se conservan (no hay que volver a bajarlas)
    const previas = (await copias()).sort()
    await p.evaluate(async () => {
      const r = await navigator.serviceWorker.register('/AutoPublicador/sw.js?v=version-nueva', { scope: '/AutoPublicador/' })
      const t = r.installing ?? r.waiting
      if (t) await new Promise((ok) => { const ver = () => t.state === 'activated' && ok(); t.addEventListener('statechange', ver); ver() })
    })
    exigir(await p.evaluate(() => navigator.serviceWorker.controller?.scriptURL.endsWith('v=version-nueva')), 'la versión nueva queda a cargo sin cerrar la app')
    exigir(previas.length > 0 && JSON.stringify((await copias()).sort()) === JSON.stringify(previas), `al actualizar la app se conservan las ${previas.length} fotos guardadas`)

    // 6) Una foto que cambia de verdad se baja; las que siguen igual, no
    const cambiada = (await (await fetch(`${s.base}/fotos/${placas[1]}`, { headers: h })).json()).at(-1) // la última: así las demás no cambian de puesto ni de tamaño
    await fetch(`${s.base}/fotos/${placas[1]}/${cambiada.id}`, { method: 'DELETE', headers: h })
    const [otra] = await fotosDistintas(p, 1)
    await fetch(`${s.base}/fotos/${placas[1]}`, { method: 'POST', headers: { ...h, 'Content-Type': 'image/jpeg' }, body: fs.readFileSync(otra) })
    const nueva = (await (await fetch(`${s.base}/fotos/${placas[1]}`, { headers: h })).json()).at(-1).id
    let ids = []
    for (let n = 0; n < 100 && !(ids.includes(nueva) && !ids.includes(cambiada.id)); n++) { await dormir(200); ids = (await copias()).map((u) => u.match(/[0-9a-f]{32}/)[0]) }
    exigir(ids.includes(nueva) && !ids.includes(cambiada.id), 'la foto nueva queda guardada y la que se cambió ya no está')
    // (Entre quitar y agregar, la hoja de ese vehículo tuvo 4 fotos y pudo pedir otras medidas de las suyas.)
    const suyas = (await (await fetch(`${s.base}/fotos/${placas[1]}`, { headers: h })).json()).map((f) => f.id)
    const bajadas = [...new Set((await copias()).filter((u) => !previas.includes(u)).map((u) => u.match(/[0-9a-f]{32}/)[0]))]
    exigir(bajadas.includes(nueva) && bajadas.every((x) => suyas.includes(x)), `no se bajó nada de los demás vehículos (${bajadas.filter((x) => !suyas.includes(x)).length})`)

    // 7) Teléfono sin espacio. Al confirmar, la base del teléfono avisa con «abort» (no con «error»): aquí se provoca ese mismo
    //    aviso, porque llenar el disco de verdad no se puede. La app tiene que decirlo, no quedarse esperando para siempre.
    await p.reload({ waitUntil: 'networkidle0' })
    await p.evaluate(() => {
      const real = IDBObjectStore.prototype.put
      IDBObjectStore.prototype.put = function (...a) { const r = real.apply(this, a); if (this.name === 'cola') r.addEventListener('success', () => this.transaction.abort()); return r }
    })
    await p.evaluate((x) => [...document.querySelectorAll('.item-resumen')].find((e) => e.textContent.replace('-', '').includes(x)).click(), placas[2])
    const precio = await p.waitForSelector('input[aria-label="Precio"]')
    await precio.click({ clickCount: 3 }); await precio.type('7777')
    const avisado = await p.waitForFunction((x) => [...document.querySelectorAll('.aviso')].some((e) => e.textContent.includes(`No se guardó ${x}`)), { timeout: 5000 }, placas[2]).then(() => true, () => false)
    exigir(avisado, 'si el cambio no se pudo guardar en el teléfono, se avisa')
    // Ese aviso también llega al servidor como «error» (OBS-10): se lee en la bitácora que descarga el dueño, con el mensaje y sin la clave
    let enBitacora = null
    for (let i = 0; i < 30 && !enBitacora; i++) {
      await new Promise((r) => setTimeout(r, 500))
      const filas = (await (await fetch(`${s.base}/catalogo/datos/exportar?formato=json&conjunto=eventos`, { headers: h })).json()).filas
      enBitacora = filas.find((f) => f.tipo === 'error' && (f.detalle ?? '').includes(`No se guardó ${placas[2]}`)) ?? null
    }
    exigir(!!enBitacora && enBitacora.app === 'catalogo' && !enBitacora.detalle.includes(s.clave), `el aviso queda en la bitácora del servidor como error${enBitacora ? ` («${enBitacora.detalle.slice(0, 80)}»)` : ''}`)
    exigir(!errores.length, `sin errores en la página${errores.length ? ': ' + errores[0] : ''}`)
  } catch (e) { fallar(e) } finally { await b.close(); await s.cerrar() }
  terminar()
})()
