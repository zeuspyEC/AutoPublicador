// PASAR DATOS DE LOS TELÉFONOS AL SERVIDOR sin perder ni duplicar nada (servidor real, dos «teléfonos» con
// almacenamiento separado, como el navegador y la app instalada):
//  1) «Navegador» pasa 3 vehículos y 3 fotos → todo llega y se verifica. Repetirlo no crea nada nuevo.
//  2) «App instalada» tiene la MISMA foto recomprimida a otro tamaño, el precio anterior y la placa escrita con 0:
//     la foto no se duplica, el precio anterior llega, el dato distinto se informa y la placa queda para revisar.
//  3) Revisión: aparece el duplicado PRB123/PRB0123 → «Unir» (confirmado) → un solo vehículo con sus fotos.
//   node pruebas/e2e/migracion.cjs        (usa dist/: npm run build antes)
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawn } = require('child_process')
const puppeteer = require('puppeteer-core')
const { CHROME } = require('./comun.cjs')

const RAIZ = path.resolve(__dirname, '../..')
const PUERTO = 8794
const BASE = `http://127.0.0.1:${PUERTO}`
const CATALOGO = `${BASE}/AutoPublicador/catalogo/`
const esperar = (ms) => new Promise((r) => setTimeout(r, ms))
const foto = (n) => ({ semilla: n }) // cada foto: formas y colores distintos (las de pruebas/e2e/fotos son casi iguales entre sí)
const unidad = (placa, extra = {}) => ({ placa, precio: 5000, agregado: '2026-11-29T00:00:00.000Z', version: '', kilometraje: '', color: '', transmision: '',
  combustible: '', destacados: '', deudas: 'aparte', negociable: true, estado: 'disponible', ...extra })

// Deja en el almacenamiento de ESE teléfono (localStorage + IndexedDB, como la app) vehículos y fotos
async function sembrar(p, unidades, fotos) {
  await p.evaluate(async (unidades, fotos) => {
    localStorage.setItem('ap.catalogo', JSON.stringify(unidades))
    const db = await new Promise((ok, mal) => {
      // Misma versión y almacenes que la app (v3: imágenes, cola sin conexión y copia de lectura)
      const r = indexedDB.open('ap-catalogo', 3)
      r.onupgradeneeded = () => {
        const db = r.result
        if (!db.objectStoreNames.contains('imagenes')) db.createObjectStore('imagenes', { keyPath: 'id' }).createIndex('placa', 'placa')
        if (!db.objectStoreNames.contains('cola')) db.createObjectStore('cola', { keyPath: 'id' })
        if (!db.objectStoreNames.contains('espejo')) db.createObjectStore('espejo', { keyPath: 'clave' })
      }
      r.onsuccess = () => ok(r.result); r.onerror = () => mal(r.error)
    })
    for (const [i, f] of fotos.entries()) {
      // Foto «realista» generada: muchas formas y colores al azar (con semilla), 1200×900, JPEG
      let s = f.b64.semilla * 9973
      const azar = () => { s = (s * 16807) % 2147483647; return s / 2147483647 }
      const g = document.createElement('canvas'); g.width = 1200; g.height = 900
      const cg = g.getContext('2d')
      for (let k = 0; k < 140; k++) { cg.fillStyle = `hsl(${Math.floor(azar() * 360)},${30 + Math.floor(azar() * 60)}%,${15 + Math.floor(azar() * 70)}%)`; cg.fillRect(azar() * 1200, azar() * 900, 40 + azar() * 500, 40 + azar() * 400) }
      let blob = await new Promise((ok) => g.toBlob(ok, 'image/jpeg', 0.9))
      if (f.recomprimir) { // la misma imagen guardada por otro teléfono: otro tamaño y otra compresión
        const img = await createImageBitmap(blob); const c = document.createElement('canvas')
        c.width = Math.round(img.width * 0.8); c.height = Math.round(img.height * 0.8); c.getContext('2d').drawImage(img, 0, 0, c.width, c.height)
        blob = await new Promise((ok) => c.toBlob(ok, 'image/jpeg', 0.7))
      }
      await new Promise((ok, mal) => { const t = db.transaction('imagenes', 'readwrite'); t.objectStore('imagenes').put({ id: `img${i}${f.placa}`, placa: f.placa, orden: i, blob }); t.oncomplete = ok; t.onerror = () => mal(t.error) })
    }
    db.close()
  }, unidades, fotos)
}
async function pasar(p) {
  await p.reload({ waitUntil: 'networkidle0' })
  await p.waitForFunction(() => /tiempo real/.test(document.querySelector('.estado-conexion')?.textContent ?? ''), { timeout: 20000 })
  await p.evaluate(() => [...document.querySelectorAll('.conexion button')].find((b) => /Pasar/.test(b.textContent)).click())
  await p.waitForFunction(() => /Paso terminado/.test(document.querySelector('.informe-migracion')?.textContent ?? '') && ![...document.querySelectorAll('.conexion button')].some((b) => /Pasando|Revisando|Comparando/.test(b.textContent)), { timeout: 120000 })
  return p.evaluate(() => JSON.parse(localStorage.getItem('ap.migracion.ultima')))
}

;(async () => {
  const fallos = []
  const exigir = (c, m) => { console.log(c ? 'ok   ' : 'FALLA', m); if (!c) fallos.push(m) }
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-migracion-'))
  const srv = spawn(path.join(RAIZ, 'servidor-local', '.venv', 'Scripts', 'python.exe'), ['servidor.py'], { cwd: path.join(RAIZ, 'servidor-local'), env: { ...process.env, AP_PUERTO: String(PUERTO), AP_DATOS: datos, AP_APP: path.join(RAIZ, 'dist') }, stdio: 'ignore' })
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new' })
  try {
    for (let i = 0; i < 40; i++) { try { if ((await fetch(`${BASE}/salud`)).ok) break } catch { /* arrancando */ } await esperar(500) }
    const clave = fs.readFileSync(path.join(datos, 'clave.txt'), 'utf8').trim()
    const api = async (ruta, init = {}) => (await fetch(BASE + ruta, { ...init, headers: { 'X-Clave': clave, ...(init.headers ?? {}) } })).json()
    // Dos «teléfonos» con almacenamiento separado (como el navegador y la app instalada)
    const navegador = await (await b.createBrowserContext()).newPage()
    const app = await (await b.createBrowserContext()).newPage()
    for (const p of [navegador, app]) { p.on('dialog', (d) => d.accept()); await p.setViewport({ width: 390, height: 844 }); await p.goto(CATALOGO, { waitUntil: 'networkidle0' }) }

    // 1) Navegador: 3 vehículos, 3 fotos
    await sembrar(navegador, [unidad('PRB123', { color: 'Azul' }), unidad('TST4567'), unidad('EJM0890', { precio: 4200 })],
      [{ placa: 'PRB123', b64: foto(1) }, { placa: 'PRB123', b64: foto(2) }, { placa: 'TST4567', b64: foto(3) }])
    await navegador.goto(`${CATALOGO}#clave=${clave}`, { waitUntil: 'networkidle0' })
    let inf = await pasar(navegador)
    exigir(inf.vehiculos.nuevos.length === 3 && inf.fotos.subidas === 3 && inf.fotos.verificadas === 3, `navegador: 3 vehículos nuevos, 3 fotos subidas y verificadas (${JSON.stringify(inf.fotos)})`)
    inf = await pasar(navegador)
    exigir(inf.vehiculos.nuevos.length === 0 && inf.vehiculos.yaEstaban.length === 3 && inf.fotos.subidas === 0 && inf.fotos.yaEstaban === 3, 'repetirlo no crea nada nuevo (idempotente)')
    let cat = await api('/catalogo')
    exigir(cat.unidades.length === 3 && Object.values(cat.fotos).flat().length === 3, 'servidor: 3 vehículos y 3 fotos, sin duplicados')

    // 2) App instalada: la misma foto recomprimida, precio anterior y la placa con 0
    await sembrar(app, [unidad('TST4567', { precio: 4800, precioAnterior: 5000, kilometraje: '150000' }), unidad('PRB0123', { precio: 3000 })],
      [{ placa: 'TST4567', b64: foto(3), recomprimir: true }])
    await app.goto(`${CATALOGO}#clave=${clave}`, { waitUntil: 'networkidle0' })
    inf = await pasar(app)
    exigir(inf.fotos.subidas === 0 && inf.fotos.parecidas === 1, `la misma foto recomprimida NO se duplica (${JSON.stringify(inf.fotos)})`)
    cat = await api('/catalogo')
    const tst = cat.unidades.find((u) => u.placa === 'TST4567')
    exigir(tst.precioAnterior === 5000 && tst.kilometraje === '150000', 'el precio anterior y el kilometraje llegan (antes se perdían)')
    exigir(tst.precio === 5000 && inf.vehiculos.conflictos.some((c) => c.placa === 'TST4567' && c.campo === 'precio'), 'precio distinto: se conserva el del servidor y se informa')
    exigir(inf.vehiculos.revisar.some((r) => r.placa === 'PRB0123' && r.parecidaA === 'PRB123'), 'PRB0123 ≈ PRB123 queda para revisar (no se une solo)')
    exigir(cat.unidades.length === 4, 'servidor: 4 registros (uno es el posible duplicado)')

    // 3) Revisión y unión confirmada
    await app.evaluate(() => [...document.querySelectorAll('.revision-catalogo button')].find((b) => /Revisar/.test(b.textContent)).click())
    await app.waitForFunction(() => /Posible duplicado/.test(document.querySelector('.revision-catalogo')?.textContent ?? ''), { timeout: 60000 })
    exigir(/PRB0123.*PRB123|PRB123.*PRB0123/.test(await app.$eval('.revision-catalogo', (e) => e.textContent)), 'la revisión muestra el posible duplicado')
    await app.evaluate(() => [...document.querySelectorAll('.revision-catalogo button')].find((b) => /^Unir/.test(b.textContent)).click())
    await app.waitForFunction(() => /unido en/.test(document.querySelector('.revision-catalogo')?.textContent ?? ''), { timeout: 30000 })
    cat = await api('/catalogo')
    exigir(cat.unidades.length === 3 && cat.unidades.some((u) => u.placa === 'PRB123') && (cat.fotos.PRB123 ?? []).length === 2, 'unión: queda PRB123 (el de más fotos) con sus 2 fotos')
    exigir(fs.readdirSync(path.join(datos, 'seguridad')).some((n) => n.startsWith('antes-de-unir')), 'antes de unir se guardó una copia de la base')
    const historial = await api('/cambios?limite=50')
    exigir(historial.some((c) => c.tipo === 'union') && historial.some((c) => c.tipo === 'conflicto') && historial.every((c) => !JSON.stringify(c).includes(clave)), 'historial: unión y conflicto anotados, sin la clave')
    exigir(Math.max(...await app.evaluate(() => [document.documentElement.scrollWidth, innerWidth])) <= 391, 'sin desborde a 390 px')
  } catch (e) {
    fallos.push(e.message); console.log('FALLA', e.message)
  } finally {
    await b.close(); srv.kill(); await esperar(800)
    try { fs.rmSync(datos, { recursive: true, force: true }) } catch { /* Windows suelta la base después */ }
  }
  console.log(fallos.length ? `\n${fallos.length} falla(s)` : '\nTodo bien')
  process.exit(fallos.length ? 1 : 0)
})()
