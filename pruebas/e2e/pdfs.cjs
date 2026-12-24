// Catálogo y fichas en PDF para Órbita (v0.47, pedido del dueño el 2026-12-21): la app, abierta en cualquier pestaña,
// arma con el diseño del catálogo el PDF general (portada, índice y una hoja por vehículo, SIN la hoja de fotos; solo carros
// disponibles: ni motos, ni vendidos, ni reservados) y la ficha de cada vehículo, y los sube al servidor. Órbita los pide con la clave y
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
  { placa: 'TST0304', precio: 7400, estado: 'reservado', manual: { marca: 'Nissan', modelo: 'Tiida', anio: '2011', cilindraje: '1.8' } },
  { placa: 'TS123T', precio: 1900, estado: 'disponible', manual: { marca: 'Honda', modelo: 'Navi', anio: '2020', cilindraje: '110 cc', carroceria: 'Motocicleta' } },
  // Bastantes para que el general pese más que una foto (6 MB): con pocos, la prueba aprobaba y el de verdad nunca llegaba (RC-38)
  ...Array.from({ length: 32 }, (_, i) => ({ placa: `TST04${String(i).padStart(2, '0')}`, precio: 15000 + i * 100, estado: 'disponible',
    manual: { marca: 'Mazda', modelo: '3', anio: String(1990 + i), cilindraje: '2.0' } })),
]
const CARROS = VEHICULOS.filter((v) => v.estado === 'disponible' && v.manual.carroceria !== 'Motocicleta').length

/** Hojas de un PDF: cada objeto «/Type /Page» (no «/Pages»). */
const hojas = (b) => (b.toString('latin1').match(/\/Type\s*\/Page(?![a-z])/g) ?? []).length

;(async () => {
  const app = await abrirApp()
  const raiz = app.url.replace(/\/?$/, '/')
  const { base, clave } = app.servidor
  const { b, p, errores } = await navegador(raiz + 'catalogo/')
  const { exigir, fallar, terminar } = comprobar('pdfs', 14)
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
    const aviso = () => p.evaluate(() => document.querySelector('.falta-pdf')?.textContent.trim() ?? '')
    const visto = await hasta(aviso, 60000)
    exigir(/^Falta el catálogo para Órbita\. Se está armando: \d+ de 37\./.test(visto ?? ''), `mientras faltan, la app lo dice con su avance («${visto}»)`)
    const l1 = await hasta(async () => { const l = await api('/catalogo/pdfs'); return l.general && vendibles.every((x) => l.fichas?.[x]) ? l : null }, 400000)
    exigir(!!l1 && !l1.fichas.TST0303, `sin abrir el catálogo, la app sube el general y una ficha por cada vehículo, también la del reservado y ninguna del vendido (${JSON.stringify(l1 && { general: !!l1.general, fichas: Object.keys(l1.fichas) })})`)
    if (!l1) throw new Error('no llegaron los PDF')

    const g = await bajar(l1.general.url)
    // Portada (con el índice de los 10 primeros, y más hojas de índice de a 22) + una hoja por cada carro a la venta: la moto, el vendido y el reservado no van, y no
    // hay hoja de fotos. Se guardan para mirarlos.
    fs.mkdirSync(SALIDA, { recursive: true })
    fs.writeFileSync(path.join(SALIDA, 'pdf-general.pdf'), g.datos)
    exigir(g.estado === 200 && g.tipo === 'application/pdf' && g.datos.subarray(0, 5).toString() === '%PDF-' && hojas(g.datos) === CARROS + 1 + Math.ceil((CARROS - 10) / 22),
      `el general se baja sin clave y trae solo los ${CARROS} carros a la venta, sin hoja de fotos: portada, índice y una por carro (${g.estado}, ${g.tipo}, ${hojas(g.datos)} hojas)`)
    exigir(g.datos.length > 6 * 1024 * 1024, `el general pesa más que el tope de una foto y llegó entero (${(g.datos.length / 1048576).toFixed(1)} MB)`)
    exigir(!!(await hasta(async () => !(await aviso()), 20000)), 'con todos en el servidor, el aviso desaparece solo')
    const f = await bajar(l1.fichas.TST0302.url)
    fs.writeFileSync(path.join(SALIDA, 'pdf-ficha.pdf'), f.datos)
    exigir(f.estado === 200 && f.tipo === 'application/pdf' && hojas(f.datos) === 1, `la ficha de un vehículo es una sola hoja con su diseño (${f.estado}, ${hojas(f.datos)} hojas)`)
    const m = await bajar(l1.fichas.TS123T.url)
    exigir(m.estado === 200 && hojas(m.datos) === 1, 'la moto tiene su ficha, para cuando la pidan')

    // Lo que no sale en el general no lo vence (RC-40): antes, una moto nueva dejaba a Órbita sin catálogo
    const cambiar = async (placa, c) => { const x = (await api('/catalogo')).unidades.find((v) => v.placa === placa); await api(`/catalogo/${placa}`, { method: 'PUT', body: JSON.stringify({ ...x, ...c }) }) }
    await cambiar('TS123T', { precio: 2100 })
    await cambiar('TST0303', { precio: 6500 })
    await cambiar('TST0304', { precio: 7100 })
    await api('/catalogo/TS124T', { method: 'PUT', body: JSON.stringify({ ...VEHICULOS.find((v) => v.placa === 'TS123T'), placa: 'TS124T', agregado: '2026-12-24T07:22:00.000Z' }) })
    const igual = (await api('/catalogo/pdfs')).general
    exigir(igual?.vigente === true && igual.url === l1.general.url, 'una moto nueva o que cambia, un vendido y un reservado no vencen el general: sigue el mismo')
    // Reservar un carro que sí sale, sí; y si la reserva se cae, vuelve a valer
    await cambiar('TST0410', { estado: 'reservado' })
    const reservado = await api('/catalogo/pdfs?anterior=1')
    await cambiar('TST0410', { estado: 'disponible' })
    exigir(reservado.general?.vigente === false && JSON.stringify(reservado.general.cambios) === '["TST0410"]' && (await api('/catalogo/pdfs')).general?.url === l1.general.url,
      `reservar un carro que sale en él lo vence al instante, y si la reserva se cae vuelve a valer (${JSON.stringify(reservado.general?.cambios)})`)

    // Otro teléfono cambia un precio: el general y esa ficha dejan de anunciarse al instante; la otra ficha sigue
    const u = (await api('/catalogo')).unidades.find((x) => x.placa === 'TST0301')
    await api('/catalogo/TST0301', { method: 'PUT', body: JSON.stringify({ ...u, precio: 7990 }) })
    const enSeguida = await api('/catalogo/pdfs')
    exigir(!enSeguida.general && !enSeguida.fichas.TST0301 && enSeguida.fichas.TST0302?.url === l1.fichas.TST0302.url,
      `al cambiar un precio, el general y esa ficha dejan de anunciarse al instante y la otra queda (${JSON.stringify({ general: !!enSeguida.general, fichas: Object.keys(enSeguida.fichas) })})`)
    const conAnterior = (await api('/catalogo/pdfs?anterior=1')).general
    exigir(conAnterior?.vigente === false && JSON.stringify(conAnterior.cambios) === '["TST0301"]' && (await bajar(conAnterior.url)).estado === 200,
      `quien lo pide recibe el anterior con vigente: false y lo que cambió, para no dejar el hueco (${JSON.stringify(conAnterior?.cambios)})`)
    // Se va el servidor justo al rehacerlos y vuelve: la app reintenta sola y no queda nada a medias
    await app.servidor.cortar()
    // …y la app abierta los rehace sola en menos de un minuto, sin esperar su vuelta de 10
    const desde = Date.now()
    const l2 = await hasta(async () => { const l = await api('/catalogo/pdfs'); return l.general && l.fichas.TST0301 ? l : null }, 300000)
    exigir(!!l2 && l2.general.url !== l1.general.url && l2.fichas.TST0301.url !== l1.fichas.TST0301.url && l2.fichas.TST0302.url === l1.fichas.TST0302.url,
      `aunque el servidor se reinicie en medio, la app rehace sola el general y esa ficha, y la otra no se toca (${l2 ? Math.round((Date.now() - desde) / 1000) + ' s' : 'no llegó'})`)

    exigir(!errores.length, `sin errores en la página${errores.length ? `: ${errores.join(' | ')}` : ''}`)
  } catch (e) {
    fallar(e)
  } finally {
    await b.close()
    app.cerrar()
  }
  terminar()
})()
