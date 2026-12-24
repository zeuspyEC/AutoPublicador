// PASAR DATOS DE LOS TELÉFONOS AL SERVIDOR sin perder ni duplicar nada (servidor real, dos «teléfonos» con
// almacenamiento separado, como el navegador y la app instalada):
//  1) «Navegador» pasa 3 vehículos y 3 fotos → todo llega y se verifica. Repetirlo no crea nada nuevo.
//  2) «App instalada» tiene la MISMA foto recomprimida a otro tamaño, el precio anterior y la placa escrita con 0:
//     la foto no se duplica, el precio anterior llega, el dato distinto se informa y la placa queda para revisar.
//  3) Revisión: aparece el duplicado PRB123/PRB0123 → «Unir» (confirmado) → un solo vehículo con sus fotos.
//  Y la comprobación al abrir (sin enviar nada): antes de pasar dice cuánto falta; después, que ya está todo; un vehículo
//  quitado en el servidor no cuenta como «falta» (antes salían siempre «N solo en este teléfono» aunque ya estuvieran allá).
//  «Se les puede decir a los clientes que se vendió» (decirVendido): sin servidor la cuida la app sola, y con un servidor
//  anterior al contrato 12 no se inventa que falte ni se da por pasada.
//   node pruebas/e2e/migracion.cjs        (usa dist/: npm run build antes)
const fs = require('fs')
const path = require('path')
const puppeteer = require('puppeteer-core')
const { CHROME, servidorLocal, comprobar, todas } = require('./comun.cjs')
const { baseDeDatosTelefono } = require('../../src/contrato.json')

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
  await p.evaluate(async (unidades, fotos, BD) => {
    localStorage.setItem('ap.catalogo', JSON.stringify(unidades))
    const db = await new Promise((ok, mal) => {
      // Misma base que la app: nombre, versión y almacenes del contrato único (src/contrato.json)
      const r = indexedDB.open(BD.nombre, BD.version)
      r.onupgradeneeded = () => {
        const db = r.result
        for (const [nombre, a] of Object.entries(BD.almacenes)) {
          if (db.objectStoreNames.contains(nombre)) continue
          const s = db.createObjectStore(nombre, { keyPath: a.clave })
          for (const i of a.indices ?? []) s.createIndex(i, i)
        }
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
  }, unidades, fotos, baseDeDatosTelefono)
}
// Abre el catálogo y espera la comprobación automática con el servidor; devuelve el aviso y los pedidos que hizo
async function abrirYComprobar(p) {
  const pedidos = []
  const anotar = (q) => { if (!['GET', 'HEAD', 'OPTIONS'].includes(q.method())) pedidos.push(`${q.method()} ${new URL(q.url()).pathname}`) }
  p.on('request', anotar)
  await p.reload({ waitUntil: 'networkidle0' })
  await p.waitForFunction(() => /tiempo real/.test(document.querySelector('.estado-conexion')?.textContent ?? ''), { timeout: 20000 })
  await p.waitForFunction(() => /Comprobado con el servidor|No se pudo comprobar/.test(document.querySelector('.conexion')?.textContent ?? '') && [...document.querySelectorAll('.conexion button')].every((b) => !b.disabled), { timeout: 120000 })
  p.off('request', anotar)
  const aviso = await p.evaluate(() => [...document.querySelectorAll('.conexion .aviso')].map((e) => e.textContent).join(' '))
  return { aviso, pedidos: pedidos.filter((x) => !/\/uso$/.test(x)), informe: await p.evaluate(() => JSON.parse(localStorage.getItem('ap.migracion.ultima'))) }
}
async function pasar(p) {
  await abrirYComprobar(p)
  await p.evaluate(() => [...document.querySelectorAll('.conexion button')].find((b) => /Pasar/.test(b.textContent)).click())
  await p.waitForFunction(() => /Paso terminado/.test(document.querySelector('.informe-migracion')?.textContent ?? '') && ![...document.querySelectorAll('.conexion button')].some((b) => /Pasando|Revisando|Comparando/.test(b.textContent)), { timeout: 120000 })
  return p.evaluate(() => JSON.parse(localStorage.getItem('ap.migracion.ultima')))
}

;(async () => {
  const { exigir, fallar, terminar } = comprobar('migracion', 21)
  const s = await servidorLocal(PUERTO, {}, 'ap-migracion-') // el arranque común: espera de verdad y dice por qué falló
  const { datos, clave } = s
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new' })
  try {
    const api = async (ruta, init = {}) => (await fetch(BASE + ruta, { ...init, headers: { 'X-Clave': clave, ...(init.headers ?? {}) } })).json()
    // Dos «teléfonos» con almacenamiento separado (como el navegador y la app instalada)
    const navegador = await (await b.createBrowserContext()).newPage()
    const app = await (await b.createBrowserContext()).newPage()
    for (const p of [navegador, app]) { p.on('dialog', (d) => d.accept()); await p.setViewport({ width: 390, height: 844 }); await p.goto(CATALOGO, { waitUntil: 'networkidle0' }) }

    // 0) Un teléfono sin servidor: el casillero se guarda en él y, si deja de estar vendido, la marca se borra
    const solo = await (await b.createBrowserContext()).newPage()
    await solo.setViewport({ width: 390, height: 844 }); await solo.goto(CATALOGO, { waitUntil: 'networkidle0' })
    await sembrar(solo, [unidad('TST0303', { estado: 'vendido' })], [])
    const CASILLERO = '.item-inventario.abierta .decir-vendido input'
    const enTelefono = () => solo.evaluate(() => { const u = JSON.parse(localStorage.getItem('ap.catalogo'))[0]; return `${u.estado} ${u.decirVendido}` })
    const abrirVendido = async () => {
      await solo.reload({ waitUntil: 'networkidle0' })
      await solo.evaluate(() => [...document.querySelectorAll('.opciones-filtro label')].find((x) => /Mostrar reservados y vendidos/.test(x.textContent)).querySelector('input').click())
      await (await solo.waitForSelector('.item-resumen')).click()
      return solo.$eval(CASILLERO, (x) => x.checked)
    }
    const ponerEstado = async (v) => { await (await solo.evaluateHandle(() => [...document.querySelectorAll('.item-inventario.abierta .campos-unidad label')].find((l) => l.querySelector('span')?.textContent === 'Estado').querySelector('select'))).select(v); await esperar(400) }
    const alAbrir = await abrirVendido()
    await solo.click(CASILLERO); await esperar(400)
    exigir(alAbrir === false && await enTelefono() === 'vendido true' && await abrirVendido() === true, 'sin servidor: un vendido guardado antes abre sin marcar; al marcarlo queda en el teléfono')
    await ponerEstado('reservado')
    const reservado = `${await enTelefono()} ${!!(await solo.$(CASILLERO))}`
    await ponerEstado('vendido')
    exigir(reservado === 'reservado false false' && await enTelefono() === 'vendido false' && await solo.$eval(CASILLERO, (x) => x.checked) === false, `sin servidor: al dejar de estar vendido se borra, y volver a venderlo no la recupera (${reservado})`)

    // 1) Navegador: 3 vehículos, 3 fotos
    await sembrar(navegador, [unidad('PRB123', { color: 'Azul' }), unidad('TST4567'), unidad('EJM0890', { precio: 4200 })],
      [{ placa: 'PRB123', b64: foto(1) }, { placa: 'PRB123', b64: foto(2) }, { placa: 'TST4567', b64: foto(3) }])
    await navegador.goto(`${CATALOGO}#clave=${clave}`, { waitUntil: 'networkidle0' })
    let r = await abrirYComprobar(navegador)
    exigir(/faltan 3 vehículos, 3 fotos/.test(r.aviso) && !r.pedidos.length && (await api('/catalogo')).unidades.length === 0,
      `antes de pasar, la comprobación dice lo que falta y no envía nada («${r.aviso.slice(0, 90)}…», pedidos: ${r.pedidos.join(', ') || 'ninguno'})`)
    let inf = await pasar(navegador)
    exigir(inf.vehiculos.nuevos.length === 3 && inf.fotos.subidas === 3 && inf.fotos.verificadas === 3, `navegador: 3 vehículos nuevos, 3 fotos subidas y verificadas (${JSON.stringify(inf.fotos)})`)
    r = await abrirYComprobar(navegador)
    exigir(/ya están en el servidor con sus fotos/.test(r.aviso) && !r.pedidos.length && r.informe.vehiculos.yaEstaban.length === 3 && r.informe.fotos.yaEstaban === 3
      && !(await navegador.evaluate(() => [...document.querySelectorAll('.conexion button')].some((b) => /Pasar/.test(b.textContent)))),
      `al volver a abrir: comprobado que ya está todo, sin enviar nada ni ofrecer pasarlo otra vez (${r.pedidos.join(', ') || 'ningún pedido'})`)
    let cat = await api('/catalogo')
    exigir(cat.unidades.length === 3 && Object.values(cat.fotos).flat().length === 3, 'servidor: 3 vehículos y 3 fotos, sin duplicados')
    // Copia vieja con avisos que el servidor ya quitó y la marca «foto» de la 0.17, que él no guarda: no son datos que falten (RC-31). El color sí: y se dice cuál, sin
    // presentar la comprobación como un pase ya hecho
    const retocar = (campos) => navegador.evaluate((campos) => {
      const us = JSON.parse(localStorage.getItem('ap.catalogo')); Object.assign(us.find((u) => u.placa === 'TST4567'), campos); localStorage.setItem('ap.catalogo', JSON.stringify(us))
    }, campos)
    await retocar({ foto: true, error: 'sin respuesta', deudaAnterior: { total: 40, hasta: '2026-12-01' } })
    r = await abrirYComprobar(navegador)
    exigir(/ya están en el servidor con sus fotos/.test(r.aviso) && !r.informe.vehiculos.completados.length, `la marca «foto» de la 0.17 y los avisos viejos (error, deuda) no cuentan como datos que faltan («${r.aviso.slice(0, 90)}»)`)
    await retocar({ color: 'Rojo' })
    r = await abrirYComprobar(navegador)
    const recuadro = await navegador.$eval('.informe-migracion', (e) => e.textContent)
    exigir(/faltan datos de 1 vehículo/.test(r.aviso) && /no se envió nada/.test(recuadro) && /Datos que faltan en el servidor: TST4567 \(color\)/.test(recuadro) && !/Paso terminado|Datos completados/.test(recuadro),
      `la comprobación no se presenta como un pase y dice qué dato falta («${recuadro.slice(0, 80)}»)`)
    await retocar({ color: '' })
    // Servidor anterior al contrato 12: ni recibe ni devuelve la marca. Sin marcar no falta nada; marcada, falta y el pase no la da por hecha
    const sinMarca = ({ decirVendido: _, ...u }) => u
    const anterior = async (q) => {
      const { pathname, search } = new URL(q.url())
      if (!/^\/catalogo(\/[A-Z]{3}\d{3,4})?$/.test(pathname) || !['GET', 'PUT'].includes(q.method())) return q.continue()
      const j = await api(pathname + search, q.method() === 'PUT' ? { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(sinMarca(JSON.parse(q.postData()))) } : {})
      return q.respond({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...j, ...(j.unidades && { unidades: j.unidades.map(sinMarca) }), ...(j.unidad && { unidad: sinMarca(j.unidad) }) }) })
    }
    await navegador.setRequestInterception(true)
    navegador.on('request', anterior)
    r = await abrirYComprobar(navegador)
    exigir(/ya están en el servidor con sus fotos/.test(r.aviso) && !r.informe.vehiculos.completados.length, `con un servidor anterior, lo que está sin marcar no cuenta como dato que falta («${r.aviso.slice(0, 90)}»)`)
    await retocar({ estado: 'vendido', decirVendido: true })
    inf = await pasar(navegador)
    exigir(inf.errores.length === 1 && /TST4567.*hay que actualizar el servidor/.test(inf.errores[0]), `y una marcada no se da por pasada: dice que hay que actualizar el servidor (${inf.errores.join(' · ')})`)
    navegador.off('request', anterior)
    await navegador.setRequestInterception(false)
    await retocar({ estado: 'disponible', decirVendido: false })
    // Un vehículo que se vendió y se quitó en el servidor sigue guardado en este teléfono: no «falta», se quitó a propósito
    await api('/catalogo/EJM0890', { method: 'DELETE' })
    r = await abrirYComprobar(navegador)
    exigir(/2 están en el servidor con sus fotos y 1 se quitó del catálogo a propósito/.test(r.aviso) && (r.informe.vehiculos.quitados ?? []).includes('EJM0890') && !r.pedidos.length,
      `quitado en el servidor: no cuenta como pendiente ni se vuelve a subir («${r.aviso.slice(0, 120)}»)`)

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
    exigir(cat.unidades.length === 3, 'servidor: 3 registros (uno es el posible duplicado; EJM0890 se quitó)')

    // 3) Revisión y unión confirmada
    await app.evaluate(() => [...document.querySelectorAll('.revision-catalogo button')].find((b) => /Revisar/.test(b.textContent)).click())
    await app.waitForFunction(() => /Posible duplicado/.test(document.querySelector('.revision-catalogo')?.textContent ?? ''), { timeout: 60000 })
    exigir(/PRB0123.*PRB123|PRB123.*PRB0123/.test(await app.$eval('.revision-catalogo', (e) => e.textContent)), 'la revisión muestra el posible duplicado')
    await app.evaluate(() => [...document.querySelectorAll('.revision-catalogo button')].find((b) => /^Unir/.test(b.textContent)).click())
    await app.waitForFunction(() => /unido en/.test(document.querySelector('.revision-catalogo')?.textContent ?? ''), { timeout: 30000 })
    cat = await api('/catalogo')
    exigir(cat.unidades.length === 2 && cat.unidades.some((u) => u.placa === 'PRB123') && (cat.fotos.PRB123 ?? []).length === 2, 'unión: queda PRB123 (el de más fotos) con sus 2 fotos')
    exigir(fs.readdirSync(path.join(datos, 'seguridad')).some((n) => n.startsWith('antes-de-unir')), 'antes de unir se guardó una copia de la base')
    const historial = await api('/cambios?limite=50')
    exigir(historial.some((c) => c.tipo === 'union') && historial.some((c) => c.tipo === 'conflicto') && todas(historial, (c) => !JSON.stringify(c).includes(clave)), 'historial: unión y conflicto anotados, sin la clave')
    exigir(Math.max(...await app.evaluate(() => [document.documentElement.scrollWidth, innerWidth])) <= 391, 'sin desborde a 390 px')
  } catch (e) {
    fallar(e)
  } finally {
    await b.close(); await s.cerrar()
  }
  terminar()
})()
