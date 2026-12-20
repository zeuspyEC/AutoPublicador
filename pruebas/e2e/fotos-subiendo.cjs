// Tocar las fotos MIENTRAS se suben, con red lenta (como con datos móviles): cada foto sale una sola vez, «Quitar» quita esa
// foto y «Hacer principal» pone esa y no otra. Al guardarse, la foto cambia de identificador (el de la cola por el del servidor):
// los toques caen a propósito antes, durante y justo después de ese cambio. Servidor y Chrome de verdad (RC-13, RC-14).
//   node pruebas/e2e/fotos-subiendo.cjs      Necesita la app compilada (npm run build)
const fs = require('fs'), os = require('os'), path = require('path')
const { servidorLocal, navegador, fotosDistintas, comprobar } = require('./comun.cjs')
const BD = require('../../src/contrato.json').baseDeDatosTelefono.nombre
const DEMORA = 700 // ms de ida y vuelta
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))

;(async () => {
  const s = await servidorLocal(8794, { AP_ACTUALIZAR_DIARIO: '0' })
  const h = { 'X-Clave': s.clave, 'Content-Type': 'application/json', Origin: s.base }
  const { exigir, fallar, terminar } = comprobar('fotos-subiendo', 19)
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
    // Una foto dañada en medio del grupo no detiene a las demás y se dice cuál es (RC-32)
    const rota = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'ap-rota-')), 'foto-rota.jpg')
    fs.writeFileSync(rota, 'esto no es una foto')
    await fetch(`${s.base}/catalogo/TST0009`, { method: 'PUT', headers: h, body: JSON.stringify({ placa: 'TST0009', precio: 3990, agregado: '2026-12-10' }) })
    const [una, otra] = await fotosDistintas(p, 2)
    await red.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 })
    await p.reload({ waitUntil: 'networkidle0' })
    const cerrado = () => [...document.querySelectorAll('.item-resumen')].find((e) => e.textContent.replace('-', '').includes('TST0009'))
    await (await p.waitForFunction(cerrado, { timeout: 15000 })).click()
    await (await p.waitForSelector('.gestor-fotos input[type=file]')).uploadFile(una, rota, otra)
    const guardadas = async () => (await (await fetch(`${s.base}/fotos/TST0009`, { headers: h })).json()).length
    for (let n = 0; n < 50 && await guardadas() < 2; n++) await dormir(200)
    exigir(await guardadas() === 2, `una foto dañada en medio no detiene a las demás (llegaron ${await guardadas()} de 2 buenas)`)
    // El aviso sale al terminar de preparar todas, y el servidor puede tener ya las 2 buenas: se espera hasta 5 s (PRU-18,
    // decidido por el dueño el 2026-12-20). Tiene que salir igual, en español y con el nombre de la foto
    await p.waitForFunction(() => /no se pudo leer/.test(document.body.innerText), { timeout: 5000, polling: 100 }).catch(() => {})
    const texto = await p.evaluate(() => document.body.innerText)
    exigir(/1 foto no se pudo leer y no se agregó \(foto-rota\.jpg\)/.test(texto) && !/could not be decoded/.test(texto), 'el aviso, en español, dice cuál no se pudo leer')
    fs.rmSync(path.dirname(rota), { recursive: true, force: true })
    exigir(!errores.length, `sin errores en la página ${errores.slice(0, 2)}`)
  } catch (ex) { fallar(ex) } finally { await b.close(); await s.cerrar() }
  terminar()
})()
