// Catálogo y fichas en PDF para Órbita (v0.47, pedido del dueño el 2026-12-21): la app, abierta en cualquier pestaña,
// arma con el diseño del catálogo el PDF general (portada, índice y una hoja por vehículo, SIN la hoja de fotos; solo carros
// disponibles: ni motos ni vendidos) y la ficha de cada vehículo, y los sube al servidor. Órbita los pide con la clave y
// los baja sin ella. Siempre el último: al cambiar un precio el viejo deja de anunciarse al instante y la app lo rehace.
// Servidor de prueba y app compilada, placas inventadas.
//   node pruebas/e2e/pdfs.cjs   (necesita npm run build)
const fs = require('fs')
const path = require('path')
const { abrirApp, navegador, fotosDistintas, comprobar, SALIDA } = require('./comun.cjs')

const VEHICULOS = [
  { placa: 'TST0301', precio: 8500, estado: 'disponible', manual: { marca: 'Toyota', modelo: 'Corolla', anio: '2012', cilindraje: '1.8' } },
  { placa: 'TST0302', precio: 12900, estado: 'disponible', manual: { marca: 'Kia', modelo: 'Sportage', anio: '2015', cilindraje: '2.0' } },
  { placa: 'TST0303', precio: 6900, estado: 'vendido', manual: { marca: 'Chevrolet', modelo: 'Aveo', anio: '2010', cilindraje: '1.6' } },
  { placa: 'TS123T', precio: 1900, estado: 'disponible', manual: { marca: 'Honda', modelo: 'Navi', anio: '2020', cilindraje: '110 cc', carroceria: 'Motocicleta' } },
]

/** Hojas de un PDF: cada objeto «/Type /Page» (no «/Pages»). */
const hojas = (b) => (b.toString('latin1').match(/\/Type\s*\/Page(?![a-z])/g) ?? []).length

;(async () => {
  const app = await abrirApp()
  const raiz = app.url.replace(/\/?$/, '/')
  const { base, clave } = app.servidor
  const { b, p, errores } = await navegador(raiz + 'catalogo/')
  const { exigir, fallar, terminar } = comprobar('pdfs', 8)
  const api = async (ruta, init = {}) => (await fetch(base + ruta, { ...init, headers: { 'X-Clave': clave, 'Content-Type': 'application/json', ...(init.headers ?? {}) } })).json()
  const hasta = async (f, ms = 120000) => { const fin = Date.now() + ms; while (Date.now() < fin) { const r = await f(); if (r) return r; await new Promise((x) => setTimeout(x, 1000)) } return null }
  /** Como lo baja Órbita: sin clave. */
  const bajar = async (url) => { const r = await fetch(base + url); return { estado: r.status, tipo: r.headers.get('content-type'), datos: Buffer.from(await r.arrayBuffer()) } }
  const vendibles = VEHICULOS.filter((v) => v.estado !== 'vendido').map((v) => v.placa)
  try {
    const fotos = await fotosDistintas(p, VEHICULOS.length)
    for (const [k, v] of VEHICULOS.entries()) {
      await api(`/catalogo/${v.placa}`, { method: 'PUT', body: JSON.stringify({ ...v, agregado: '2026-12-21T10:00:00.000Z' }) })
      await fetch(`${base}/fotos/${v.placa}`, { method: 'POST', body: fs.readFileSync(fotos[k]), headers: { 'X-Clave': clave, 'Content-Type': 'image/jpeg' } })
    }
    exigir((await fetch(base + '/catalogo/pdfs')).status === 401, 'la lista de PDF pide la clave')
    // La app en su pestaña de siempre: el catálogo no se abre
    await p.evaluate(() => {
      localStorage.setItem('ap.perfil', JSON.stringify({ nombre: 'Vendedor de Prueba', telefono: '0987654321', estiloTelefono: 'puntos', horario: 'Todos los días de 08:30 a 17:30' }))
      localStorage.setItem('ap.vista', 'crear')
    })
    await p.goto(raiz, { waitUntil: 'networkidle0' })
    const l1 = await hasta(async () => { const l = await api('/catalogo/pdfs'); return l.general && vendibles.every((x) => l.fichas?.[x]) ? l : null }, 240000)
    exigir(!!l1 && !l1.fichas.TST0303, `sin abrir el catálogo, la app sube el general y una ficha por cada vehículo a la venta, ninguna del vendido (${JSON.stringify(l1 && { general: !!l1.general, fichas: Object.keys(l1.fichas) })})`)
    if (!l1) throw new Error('no llegaron los PDF')

    const g = await bajar(l1.general.url)
    // Portada (con pocos vehículos lleva el índice) + una hoja por cada carro a la venta: la moto y el vendido no van, y no
    // hay hoja de fotos. Se guardan para mirarlos.
    fs.mkdirSync(SALIDA, { recursive: true })
    fs.writeFileSync(path.join(SALIDA, 'pdf-general.pdf'), g.datos)
    exigir(g.estado === 200 && g.tipo === 'application/pdf' && g.datos.subarray(0, 5).toString() === '%PDF-' && hojas(g.datos) === 3,
      `el general se baja sin clave y trae solo los 2 carros a la venta, sin hoja de fotos: portada con índice + 2 = 3 hojas (${g.estado}, ${g.tipo}, ${hojas(g.datos)} hojas)`)
    const f = await bajar(l1.fichas.TST0302.url)
    fs.writeFileSync(path.join(SALIDA, 'pdf-ficha.pdf'), f.datos)
    exigir(f.estado === 200 && f.tipo === 'application/pdf' && hojas(f.datos) === 1, `la ficha de un vehículo es una sola hoja con su diseño (${f.estado}, ${hojas(f.datos)} hojas)`)
    const m = await bajar(l1.fichas.TS123T.url)
    exigir(m.estado === 200 && hojas(m.datos) === 1, 'la moto tiene su ficha, para cuando la pidan')

    // Otro teléfono cambia un precio: el general y esa ficha dejan de anunciarse al instante; la otra ficha sigue
    const u = (await api('/catalogo')).unidades.find((x) => x.placa === 'TST0301')
    await api('/catalogo/TST0301', { method: 'PUT', body: JSON.stringify({ ...u, precio: 7990 }) })
    const enSeguida = await api('/catalogo/pdfs')
    exigir(!enSeguida.general && !enSeguida.fichas.TST0301 && enSeguida.fichas.TST0302?.url === l1.fichas.TST0302.url,
      `al cambiar un precio, el general y esa ficha dejan de anunciarse al instante y la otra queda (${JSON.stringify({ general: !!enSeguida.general, fichas: Object.keys(enSeguida.fichas) })})`)
    // …y la app abierta los rehace sola en menos de un minuto, sin esperar su vuelta de 10
    const desde = Date.now()
    const l2 = await hasta(async () => { const l = await api('/catalogo/pdfs'); return l.general && l.fichas.TST0301 ? l : null }, 150000)
    exigir(!!l2 && l2.general.url !== l1.general.url && l2.fichas.TST0301.url !== l1.fichas.TST0301.url && l2.fichas.TST0302.url === l1.fichas.TST0302.url,
      `la app rehace sola el general y esa ficha, y la otra no se toca (${l2 ? Math.round((Date.now() - desde) / 1000) + ' s' : 'no llegó'})`)

    exigir(!errores.length, `sin errores en la página${errores.length ? `: ${errores.join(' | ')}` : ''}`)
  } catch (e) {
    fallar(e)
  } finally {
    await b.close()
    app.cerrar()
  }
  terminar()
})()
