// Fotos con precio en el servidor del negocio (v0.45, pedido de Órbita autorizado por el dueño el 2026-12-20): la app las
// prepara en segundo plano SIN abrir «General» y las sube; el servidor las entrega públicas por su dirección (con y sin
// «?lado=») y las anuncia en /catalogo. Siempre la última: al cambiar un precio en otro teléfono, la vieja deja de existir
// al instante y la app rehace y sube solo esa. Servidor de prueba y app compilada, placas inventadas.
//   node pruebas/e2e/tarjetas.cjs   (necesita npm run build)
const fs = require('fs')
const { abrirApp, navegador, fotosDistintas, comprobar } = require('./comun.cjs')

const VEHICULOS = [
  { placa: 'TST0201', precio: 8500, estado: 'disponible', manual: { marca: 'Toyota', modelo: 'Corolla', anio: '2012', cilindraje: '1.8' } },
  { placa: 'TST0202', precio: 12900, estado: 'disponible', manual: { marca: 'Kia', modelo: 'Sportage', anio: '2015', cilindraje: '2.0' } },
]

;(async () => {
  const app = await abrirApp()
  const raiz = app.url.replace(/\/?$/, '/')
  const { base, clave } = app.servidor
  const { b, p, errores } = await navegador(raiz + 'catalogo/')
  const { exigir, fallar, terminar } = comprobar('tarjetas', 11)
  const api = async (ruta, init = {}) => (await fetch(base + ruta, { ...init, headers: { 'X-Clave': clave, 'Content-Type': 'application/json', ...(init.headers ?? {}) } })).json()
  const hasta = async (f, ms = 90000) => { const fin = Date.now() + ms; while (Date.now() < fin) { const r = await f(); if (r) return r; await new Promise((x) => setTimeout(x, 1000)) } return null }
  /** Una foto con precio pedida SIN clave, como la pide Órbita: estado, tipo, caché y medidas. */
  const medir = (url) => p.evaluate(async (u) => {
    const r = await fetch(u, { cache: 'no-store' })
    if (!r.ok) return { estado: r.status }
    const im = await createImageBitmap(await r.blob())
    return { estado: r.status, tipo: r.headers.get('content-type'), cache: r.headers.get('cache-control'), ancho: im.width, alto: im.height }
  }, base + url)
  try {
    const fotos = await fotosDistintas(p, VEHICULOS.length + 1)
    const subir = async (placa, archivo) => (await fetch(`${base}/fotos/${placa}`, { method: 'POST', body: fs.readFileSync(archivo), headers: { 'X-Clave': clave, 'Content-Type': 'image/jpeg' } })).json()
    for (const [k, v] of VEHICULOS.entries()) {
      await api(`/catalogo/${v.placa}`, { method: 'PUT', body: JSON.stringify({ ...v, agregado: '2026-12-20T10:00:00.000Z' }) })
      await subir(v.placa, fotos[k])
    }
    const segunda = await subir('TST0202', fotos[VEHICULOS.length]) // el Sportage tiene dos fotos
    // La app de publicaciones en su pestaña de siempre: «General» no se abre
    await p.evaluate(() => {
      localStorage.setItem('ap.perfil', JSON.stringify({ nombre: 'Vendedor de Prueba', telefono: '0987654321', estiloTelefono: 'puntos', horario: 'Todos los días de 08:30 a 17:30' }))
      localStorage.setItem('ap.vista', 'crear')
    })
    await p.goto(raiz, { waitUntil: 'networkidle0' })
    const t1 = await hasta(async () => { const t = (await api('/catalogo')).tarjetas; return VEHICULOS.every((v) => t?.[v.placa]?.precio === v.precio) ? t : null })
    const vista = await p.$eval('.barra nav button.activa', (x) => x.textContent).catch(() => '')
    exigir(!!t1 && vista !== 'General', `sin abrir «General», la app prepara y sube la foto con precio de cada disponible (${JSON.stringify(t1 && Object.keys(t1))}, pestaña «${vista}»)`)
    if (!t1) throw new Error('no llegaron las fotos con precio')

    const m = await medir(t1.TST0201.url)
    exigir(m.estado === 200 && m.tipo === 'image/jpeg' && m.ancho === 1080 && m.alto === 1350 && /immutable/.test(m.cache ?? ''), `se descarga sin clave: JPEG 1080 × 1350, en caché para siempre (${JSON.stringify(m)})`)
    const r = await medir(t1.TST0201.url + '?lado=600')
    exigir(r.estado === 200 && r.ancho === 600 && r.alto === 750, `con «?lado=600» llega reducida a 600 × 750 (${JSON.stringify(r)})`)

    // Otro teléfono cambia el precio: la vieja deja de anunciarse y de entregarse AL INSTANTE (nunca una referencia vieja)
    const u = (await api('/catalogo')).unidades.find((x) => x.placa === 'TST0201')
    await api('/catalogo/TST0201', { method: 'PUT', body: JSON.stringify({ ...u, precio: 7990 }) })
    const enSeguida = (await api('/catalogo')).tarjetas
    const vieja = await medir(t1.TST0201.url)
    exigir(enSeguida.TST0201?.precio !== 8500 && vieja.estado === 404, `al cambiar el precio la vieja ya no se anuncia ni se entrega (anunciada: ${JSON.stringify(enSeguida.TST0201 ?? null)}, descarga: ${vieja.estado})`)
    // …y la app abierta la rehace sola y la sube; la del otro vehículo no se toca
    const t2 = await hasta(async () => { const t = (await api('/catalogo')).tarjetas; return t?.TST0201?.precio === 7990 ? t : null })
    exigir(!!t2 && t2.TST0201.url !== t1.TST0201.url && t2.TST0202?.url === t1.TST0202.url && (await medir(t2.TST0201.url)).ancho === 1080,
      `la app la rehace sola con el precio nuevo y la sube; la del otro vehículo queda igual (${JSON.stringify(t2 && { antes: t1.TST0201.url, ahora: t2.TST0201.url })})`)
    // Otra foto pasa a ser la principal (mejor tomada): la vieja se va al instante y la app hace la nueva sobre esa
    const orden = (await api('/fotos/TST0202')).map((f) => f.id)
    await api('/fotos/TST0202/orden', { method: 'PUT', body: JSON.stringify({ ids: [segunda.id, ...orden.filter((x) => x !== segunda.id)] }) })
    const sinVieja = !(await api('/catalogo')).tarjetas.TST0202 && (await medir(t1.TST0202.url)).estado === 404
    const t3 = await hasta(async () => { const t = (await api('/catalogo')).tarjetas; return t?.TST0202 && t.TST0202.url !== t1.TST0202.url ? t : null })
    exigir(sinVieja && !!t3 && (await medir(t3.TST0202.url)).ancho === 1080, `al cambiar la foto principal la vieja se retira al instante y la app sube la nueva (${JSON.stringify(t3?.TST0202 ?? null)})`)
    // Reservado: deja de ofrecerse
    const u2 = (await api('/catalogo')).unidades.find((x) => x.placa === 'TST0202')
    await api('/catalogo/TST0202', { method: 'PUT', body: JSON.stringify({ ...u2, estado: 'reservado' }) })
    exigir(!(await api('/catalogo')).tarjetas.TST0202 && (await medir(t3.TST0202.url)).estado === 404, 'un vehículo reservado deja de tener foto con precio')

    // Sin señal justo al subir (la subida se corta): no se pierde; se reintenta sola y llega
    let bloquear = true
    await p.setRequestInterception(true)
    p.on('request', (q) => (bloquear && q.method() === 'PUT' && q.url().includes('/tarjeta') ? q.abort('internetdisconnected') : q.continue()))
    const u3 = (await api('/catalogo')).unidades.find((x) => x.placa === 'TST0201')
    await api('/catalogo/TST0201', { method: 'PUT', body: JSON.stringify({ ...u3, precio: 7800 }) })
    await new Promise((x) => setTimeout(x, 12000))
    const mientras = (await api('/catalogo')).tarjetas.TST0201 ?? null
    bloquear = false
    const t4 = await hasta(async () => { const t = (await api('/catalogo')).tarjetas; return t?.TST0201?.precio === 7800 ? t : null }, 120000)
    exigir(mientras === null && !!t4, `si la subida se corta, nunca queda una vieja anunciada y se reintenta sola hasta que llega (mientras: ${JSON.stringify(mientras)}, después: ${JSON.stringify(t4?.TST0201 ?? null)})`)

    // Datos del negocio para Órbita (v0.46): la app los sube sola, los mismos de las fotos con precio y el PDF
    const esperado = { nombre: 'Tu Primer Carro', asesor: 'Vendedor de Prueba', telefono: '098 765 4321', ubicacion: 'Sector El Inca (Norte de Quito)' }
    const neg = await hasta(async () => { const c = await api('/catalogo'); return JSON.stringify(c.negocio) === JSON.stringify(esperado) ? c : null }, 60000)
    const cambios = neg && await api(`/catalogo/cambios?desde=${neg.hasta - 1}`)
    exigir(!!neg && JSON.stringify(cambios?.negocio) === JSON.stringify(esperado), `la app sube los datos del negocio y salen en /catalogo y /catalogo/cambios (${JSON.stringify(neg?.negocio ?? null)})`)
    // El administrador cambia su nombre en Ajustes → el servidor lo tiene en segundos, sin tocar nada más
    await p.evaluate(() => [...document.querySelectorAll('.barra nav button')].find((x) => x.textContent.trim() === 'Ajustes')?.click())
    const campo = await p.waitForSelector('input[autocomplete="name"]', { timeout: 10000 })
    await campo.click({ clickCount: 3 })
    await campo.type('Asesora Nueva')
    const nuevo = await hasta(async () => { const n = (await api('/catalogo')).negocio; return n?.asesor === 'Asesora Nueva' ? n : null }, 60000)
    const lista = await api('/cambios?limite=50') // una lista, lo más nuevo primero
    const anotados = (Array.isArray(lista) ? lista : []).filter((c) => c.tipo === 'negocio').map((c) => c.detalle?.asesor)
    exigir(!!nuevo && nuevo.telefono === esperado.telefono && anotados[0] === 'Asesora Nueva' && !anotados.some((x) => x && x !== 'Asesora Nueva' && x !== 'Vendedor de Prueba'),
      `al cambiar el nombre en el perfil, el cambio llega a /catalogo y no se anotan nombres a medias (${JSON.stringify(nuevo)}; anotados: ${JSON.stringify(anotados)})`)

    exigir(!errores.length, `sin errores en la página${errores.length ? `: ${errores.join(' | ')}` : ''}`)
  } catch (e) {
    fallar(e)
  } finally {
    await b.close()
    app.cerrar()
  }
  terminar()
})()
