// Del catálogo a la publicación (v0.48, pedido del dueño el 2026-12-21): un vehículo que entró solo (carpeta compartida) no
// tiene publicación guardada. Se llega a sus títulos y descripciones desde el catálogo y desde el Historial, con los datos
// oficiales que ya tiene, sin volver a consultar, sin cambiar el catálogo y sin duplicar. Placas inventadas.
//   node pruebas/e2e/ficha-catalogo.cjs   (necesita npm run build)
const { abrirApp, navegador, comprobar } = require('./comun.cjs')

const oficial = (placa, marca, modelo, anio) => ({ placa, consultado: '2026-12-20T10:00:00.000Z', atm: { encontrada: false },
  sri: { encontrada: true, registrada: placa, base: { numeroPlaca: placa, descripcionMarca: marca, descripcionModelo: modelo, anioAuto: anio, descripcionPais: 'FRANCIA' }, rubros: [], pagos: [] } })
const VEHICULOS = [
  { placa: 'TST0401', precio: 3900, estado: 'disponible', negociable: true, color: 'Plomo', agregado: '2026-12-20T10:00:00.000Z', consulta: oficial('TST0401', 'PEUGEOT', 'BREAK 306 XR 1.6', 2002) },
  { placa: 'TST0402', precio: 0, estado: 'disponible', negociable: true, agregado: '2026-12-20T11:00:00.000Z', consulta: oficial('TST0402', 'TOYOTA', 'COROLLA 1.8', 2012) }, // sin precio todavía
  { placa: 'TST0403', precio: 5000, estado: 'vendido', negociable: true, agregado: '2026-12-20T12:00:00.000Z', consulta: oficial('TST0403', 'KIA', 'RIO 1.4', 2015) },
  { placa: 'TST0404', precio: 6000, estado: 'reservado', negociable: true, agregado: '2026-12-20T13:00:00.000Z', consulta: oficial('TST0404', 'MAZDA', 'DEMIO 1.3', 2008) },
]

;(async () => {
  const app = await abrirApp()
  const raiz = app.url.replace(/\/?$/, '/')
  const { base, clave } = app.servidor
  const { b, p, errores } = await navegador(raiz + 'catalogo/')
  const { exigir, fallar, terminar } = comprobar('ficha-catalogo', 11)
  const api = async (ruta, init = {}) => (await fetch(base + ruta, { ...init, headers: { 'X-Clave': clave, 'Content-Type': 'application/json' } })).json()
  const espera = (ms) => new Promise((x) => setTimeout(x, ms))
  const hasta = async (f, ms = 20000) => { const fin = Date.now() + ms; while (Date.now() < fin) { const r = await f().catch(() => null); if (r) return r; await espera(300) } return null }
  // Con lo escrito en los cuadros (títulos y descripción van en textarea); NFKC: las negritas vuelven a letras normales
  const texto = () => p.evaluate(() => { const m = document.querySelector('main'); return m ? [m.innerText, ...[...m.querySelectorAll('textarea')].map((x) => x.value)].join('\n').normalize('NFKC') : '' })
  const pulsar = (t, dentro = 'body') => p.evaluate((t, dentro) => { const x = [...document.querySelectorAll(`${dentro} button, ${dentro} a`)].find((y) => y.textContent.trim().startsWith(t)); x?.click(); return !!x }, t, dentro)
  const lista = async () => { const t = await texto(); return /Publicación lista/.test(t) && t }
  const guardadas = () => p.evaluate(() => JSON.parse(localStorage.getItem('ap.historial') ?? '[]').map((x) => x.placa))
  const datos = async () => JSON.stringify((await api('/catalogo')).unidades.map((u) => [u.placa, u.precio, u.estado, u.color, u.manual, u.edicion]).sort())
  try {
    for (const v of VEHICULOS) await api(`/catalogo/${v.placa}`, { method: 'PUT', body: JSON.stringify(v) })
    const antes = await datos()
    await p.evaluate(() => {
      localStorage.setItem('ap.perfil', JSON.stringify({ nombre: 'Vendedor de Prueba', telefono: '0987654321', estiloTelefono: 'puntos', horario: '' }))
      localStorage.setItem('ap.vista', 'crear')
    })

    // 1. Desde el catálogo: se abre el vehículo y su botón lleva a la publicación
    await p.goto(raiz + 'catalogo/', { waitUntil: 'networkidle0' })
    await hasta(() => p.evaluate(() => { const x = [...document.querySelectorAll('.item-resumen')].find((y) => y.textContent.includes('TST0401')); x?.click(); return !!x }))
    const boton = await hasta(() => pulsar('Títulos y descripciones', '.item-inventario.abierta'))
    const t1 = await hasta(lista)
    exigir(!!boton && !!t1 && /peugeot 306/i.test(t1) && /2002/.test(t1) && /3[.,]?900/.test(t1), 'desde el catálogo se abren sus títulos y descripciones, con los datos oficiales y el precio')
    const variaciones = await p.evaluate(() => [...document.querySelectorAll('main button')].filter((x) => /^Copiar/.test(x.textContent.trim())).length)
    exigir(variaciones >= 2 && !(await p.evaluate(() => location.search)), `se puede copiar (${variaciones} botones) y la dirección queda limpia`)
    const enPantalla = await hasta(() => p.evaluate(() => { const y = [...document.querySelectorAll('h2')].find((x) => x.textContent.includes('Publicación lista'))?.getBoundingClientRect().top; return y > -50 && y < innerHeight }))
    exigir(!!enPantalla, 'se abre directo en «Publicación lista», sin tener que bajar')

    // 2. Desde el Historial: los que no tienen publicación, con copiar directo; el vendido y el reservado no
    await pulsar('Historial', '.barra nav')
    const seccion = () => p.evaluate(() => document.querySelector('[aria-labelledby="t-del-catalogo"]')?.innerText ?? '')
    const s = (await hasta(seccion)) ?? ''
    exigir(/\(2\)/.test(s) && /TST0401/.test(s) && /TST0402/.test(s) && !/TST0403|TST0404/.test(s) && /Copiar título/.test(s) && /Copiar descripción/.test(s), 'el Historial los lista con «Copiar título» y «Copiar descripción», sin el vendido ni el reservado')
    exigir(/Precio pendiente/.test(s) && !/\$0\b/.test(s), 'el que no tiene precio dice «Precio pendiente», nunca $0')
    await p.evaluate(() => [...document.querySelectorAll('[aria-labelledby="t-del-catalogo"] li')].find((x) => x.textContent.includes('TST0402')).querySelector('.fila .boton.secundario:last-child').click())
    const t2 = await hasta(async () => { const t = await lista(); return t && /corolla/i.test(t) && t })
    exigir(!!t2 && !/\$\s?0\b/.test(t2), 'desde el Historial también se abre, y sin precio no anuncia $0')

    // 3. Mirar no guarda ni cambia el catálogo; guardar dos veces no duplica
    await espera(2500)
    exigir((await datos()) === antes && (await guardadas()).length === 0, 'abrirlos no cambia el catálogo ni guarda nada')
    // Con el servidor lento (el teléfono del negocio, por internet) y otro vehículo abierto antes: nunca se ve el anterior con sus
    // botones de copiar mientras llega el pedido (RC-42). Se mira cada 20 ms desde que la página empieza a dibujarse
    await p.evaluateOnNewDocument(() => {
      const real = window.fetch
      window.fetch = async (u, i) => {
        const r = await real(u, i), demora = Number(localStorage.getItem('demora') ?? 0)
        if (demora && new URL(String(u), location.href).pathname === '/catalogo' && !i?.method) { const t = await r.text(); await new Promise((f) => setTimeout(f, demora)); return new Response(t, { status: r.status, headers: r.headers }) }
        return r
      }
      window.vistos = new Set()
      setInterval(() => {
        const m = document.querySelector('main'); if (!m) return
        const lista = [...m.querySelectorAll('h2')].some((x) => /Publicación lista/.test(x.textContent))
        const t = [...m.querySelectorAll('textarea')].map((x) => x.value).join(' ').normalize('NFKC')
        if (/Abriendo .*TST0401/.test(m.innerText)) window.vistos.add('abriendo')
        if (lista) window.vistos.add(/corolla/i.test(t) ? 'el anterior' : /peugeot 306/i.test(t) ? 'el pedido' : 'otra cosa')
      }, 20)
    })
    await p.evaluate(() => localStorage.setItem('demora', '1500'))
    await p.goto(raiz + '?placa=TST0401', { waitUntil: 'domcontentloaded' })
    await hasta(() => p.evaluate(() => window.vistos.has('el pedido')))
    const vistos = await p.evaluate(() => [...window.vistos])
    exigir(vistos.join() === 'abriendo,el pedido', `mientras llega el catálogo dice que lo está abriendo y no enseña el vehículo anterior (se vio: ${vistos.join(' → ')})`)
    await p.evaluate(() => localStorage.removeItem('demora'))
    await p.goto(raiz + '?placa=TST0999', { waitUntil: 'networkidle0' })
    const t3 = await hasta(async () => { const t = await lista(); return t && (await p.evaluate(() => document.querySelector('.aviso-flotante')?.textContent ?? '')).includes('TST0999 no está en el catálogo') && t })
    exigir(!!t3 && /peugeot 306/i.test(t3), 'si el pedido no está en el catálogo lo dice, y vuelve lo que estaba abierto')

    for (let i = 0; i < 2; i++) {
      await p.goto(raiz + '?placa=TST0401', { waitUntil: 'networkidle0' })
      await hasta(async () => { const t = await lista(); return t && /peugeot 306/i.test(t) })
      await pulsar('Guardar en el historial', 'main')
      await espera(500)
    }
    await pulsar('Historial', '.barra nav')
    await espera(500)
    const g = await guardadas(), s2 = await seccion()
    exigir(g.filter((x) => x === 'TST0401').length === 1 && !/TST0401/.test(s2) && /TST0402/.test(s2), `guardado dos veces queda una sola publicación y sale de «por publicar» (${JSON.stringify(g)})`)

    exigir(!errores.length, `sin errores en la página${errores.length ? `: ${errores.join(' | ')}` : ''}`)
  } catch (e) {
    fallar(e)
  } finally {
    await b.close()
    app.cerrar()
  }
  terminar()
})()
