// Tocar las fotos MIENTRAS se suben, con red lenta (como con datos móviles): cada foto sale una sola vez, «Quitar» quita esa
// foto y «Hacer principal» pone esa y no otra. Al guardarse, la foto cambia de identificador (el de la cola por el del servidor):
// los toques caen a propósito antes, durante y justo después de ese cambio. Servidor y Chrome de verdad (RC-13, RC-14).
//   node pruebas/e2e/fotos-subiendo.cjs      Necesita la app compilada (npm run build)
const { servidorLocal, navegador, fotosDistintas } = require('./comun.cjs')
const BD = require('../../src/contrato.json').baseDeDatosTelefono.nombre
const DEMORA = 700 // ms de ida y vuelta
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))

;(async () => {
  const s = await servidorLocal(8794, { AP_ACTUALIZAR_DIARIO: '0' })
  const h = { 'X-Clave': s.clave, 'Content-Type': 'application/json', Origin: s.base }
  const fallos = []
  const exigir = (c, m) => { console.log(c ? 'ok   ' : 'FALLA', m); if (!c) fallos.push(m) }
  const { b, p, errores } = await navegador(s.base + '/AutoPublicador/catalogo/')
  p.on('dialog', (d) => void d.accept())
  // [qué botón, foto que se toca, cuánto después de verla «Subiendo…»]
  const casos = [['Quitar foto', 1, 60], ['Quitar foto', 1, DEMORA * 1.5], ['Hacer principal', 2, 60], ['Hacer principal', 2, DEMORA * 1.5]]
  try {
    await p.evaluate((x) => localStorage.setItem('ap.servidor', JSON.stringify(x)), { url: s.base, clave: s.clave })
    const red = await p.createCDPSession()
    await red.send('Network.enable')
    for (const [i, [boton, cual, espera]] of casos.entries()) {
      const placa = `TST000${i + 1}`
      const caso = `«${boton}» ${Math.round(espera)} ms después de empezar a subirse`
      await fetch(`${s.base}/catalogo/${placa}`, { method: 'PUT', headers: h, body: JSON.stringify({ placa, precio: 3990, agregado: '2026-12-10' }) })
      const archivos = await fotosDistintas(p, 4)
      await red.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
      await p.reload({ waitUntil: 'networkidle0' })
      const abrir = (x) => [...document.querySelectorAll('.item-resumen')].find((e) => e.textContent.replace('-', '').includes(x))
      await p.waitForFunction(abrir, { timeout: 15000 }, placa)
      await p.evaluate((x) => [...document.querySelectorAll('.item-resumen')].find((e) => e.textContent.replace('-', '').includes(x)).click(), placa)
      const entrada = await p.waitForSelector('.gestor-fotos input[type=file]')
      await p.evaluate(() => {
        window.maximo = 0
        new MutationObserver(() => { window.maximo = Math.max(window.maximo, document.querySelectorAll('.miniaturas li').length) }).observe(document.body, { subtree: true, childList: true })
      })
      await red.send('Network.emulateNetworkConditions', { offline: false, latency: DEMORA, downloadThroughput: -1, uploadThroughput: -1 })
      await entrada.uploadFile(...archivos)
      const li = `.miniaturas li:nth-child(${cual + 1})`
      await p.waitForFunction((l) => document.querySelector(l)?.textContent.includes('Subiendo'), { timeout: 60000, polling: 20 }, li)
      // La huella de ESA foto (la de la cola es un archivo del teléfono): es lo único que no cambia al guardarse
      const sha = await p.evaluate(async (l) => {
        const datos = await (await fetch(document.querySelector(l + ' img').src)).arrayBuffer()
        return [...new Uint8Array(await crypto.subtle.digest('SHA-256', datos))].map((x) => x.toString(16).padStart(2, '0')).join('')
      }, li)
      await dormir(espera)
      await p.evaluate((l, t) => document.querySelector(`${l} button[aria-label="${t}"]`).click(), li, boton)
      const fotos = async () => (await fetch(`${s.base}/fotos/${placa}`, { headers: h })).json()
      // Hasta que la cola del teléfono quede vacía (todo confirmado por el servidor), no un tiempo fijo
      const enCola = () => p.evaluate((nombre) => new Promise((ok, mal) => {
        const a = indexedDB.open(nombre)
        a.onerror = () => mal(a.error)
        a.onsuccess = () => { const n = a.result.transaction('cola').objectStore('cola').count(); n.onsuccess = () => { a.result.close(); ok(n.result) } }
      }), BD)
      for (let n = 0; n < 150 && await enCola(); n++) await dormir(200)
      exigir(await enCola() === 0, `${caso}: la cola del teléfono se vació`)
      await dormir(DEMORA * 3) // la última lectura de la lista
      const f = await fotos()
      if (boton === 'Quitar foto') exigir(f.length === 3 && !f.some((x) => x.sha256 === sha), `${caso}: se quita esa foto (quedan ${f.length} de 4)`)
      else exigir(f.length === 4 && f[0].sha256 === sha, `${caso}: esa queda de principal (quedó en el puesto ${f.findIndex((x) => x.sha256 === sha) + 1})`)
      const pantalla = await p.$$eval('.miniaturas li', (x) => x.length)
      exigir(pantalla === f.length, `la pantalla dice lo mismo que el servidor (${pantalla} y ${f.length})`)
      const maximo = await p.evaluate(() => window.maximo)
      exigir(maximo <= 4, `ninguna foto salió dos veces, ni un instante (máximo a la vez: ${maximo})`)
    }
    exigir(!errores.length, `sin errores en la página ${errores.slice(0, 2)}`)
  } catch (ex) { exigir(false, String(ex.stack ?? ex)) } finally { await b.close(); await s.cerrar() }
  console.log(fallos.length ? `\n✖ ${fallos.length} fallaron` : '\n✔ Tocar las fotos mientras se suben: todo bien')
  process.exit(fallos.length ? 1 : 0)
})()
