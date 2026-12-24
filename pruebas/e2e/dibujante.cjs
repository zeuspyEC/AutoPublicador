// El servidor rehace solo el catálogo en PDF, las fichas y las fotos con precio (v0.53, FOT-40, pedido del dueño el 2026-12-24):
// nadie abre la app. Al cambiar algo que se ve, el servidor abre su página en un Chrome sin ventana, la espera y lo cierra. Aquí
// corre el servidor de verdad con el Chrome de esta PC; nada se simula. También: qué NO lo despierta, que usa su clave de vendedor
// y no la del administrador, que el teléfono abierto no lo repite, que se apaga quitándole el acceso y qué pasa si falla.
//   node pruebas/e2e/dibujante.cjs   (necesita npm run build)
const { execFileSync, spawnSync } = require('child_process')
const fs = require('fs')
const path = require('path')
const { servidorLocal, navegador, fotosDistintas, comprobar, todas, CHROME } = require('./comun.cjs')

/** Lo que contesta el SRI: en cada consulta inventa otro código para el mismo valor. */
const oficial = (codigo, hora) => ({ consultado: `2026-12-23T${hora}:00:00.000Z`, atm: { encontrada: false },
  sri: { encontrada: true, base: {}, pagos: [], rubros: [{ codigoRubro: codigo, descripcionRubro: 'TASA SPPAT', valorRubro: 41.5, anioDesdePago: 2026, anioHastaPago: 2026 }] } })
const VEHICULOS = [
  { placa: 'TST0701', precio: 8500, estado: 'disponible', color: 'Azul', consulta: oficial(11, '10'), manual: { marca: 'Toyota', modelo: 'Corolla', anio: '2012', cilindraje: '1.8' } },
  { placa: 'TST0702', precio: 12900, estado: 'disponible', color: 'Gris', manual: { marca: 'Kia', modelo: 'Sportage', anio: '2015', cilindraje: '2.0' } },
  { placa: 'TST0703', precio: 4300, estado: 'disponible', color: 'Rojo', manual: { marca: 'Suzuki', modelo: 'Forsa', anio: '1994', cilindraje: '1.3' } },
  { placa: 'TST0704', precio: 7400, estado: 'reservado', color: 'Negro', manual: { marca: 'Nissan', modelo: 'Tiida', anio: '2011', cilindraje: '1.8' } },
  { placa: 'TST0705', precio: 6900, estado: 'vendido', color: 'Verde', manual: { marca: 'Chevrolet', modelo: 'Aveo', anio: '2010', cilindraje: '1.6' } },
  { placa: 'TS706T', precio: 1900, estado: 'disponible', color: 'Blanco', manual: { marca: 'Honda', modelo: 'Navi', anio: '2020', cilindraje: '110 cc', carroceria: 'Motocicleta' } },
]
const NEGOCIO = { nombre: 'Tu Primer Carro', asesor: 'Vendedor de Prueba', telefono: '098 765 4321', ubicacion: 'Sector de Prueba (Norte)' }
const VENTAJAS = ['Garantía incluida', 'Entrega inmediata']
const HORARIO = 'Todos los días de 08:30 a 17:30'
const PYTHON = path.join(__dirname, '../../servidor-local/.venv/Scripts/python.exe')
const hojas = (b) => (b.toString('latin1').match(/\/Type\s*\/Page(?![a-z])/g) ?? []).length

;(async () => {
  const { exigir, fallar, terminar } = comprobar('dibujante', 20)
  const srv = await servidorLocal(8797, { AP_NAVEGADOR: CHROME, AP_DIBUJANTE_CALMA_S: '3', AP_DIBUJANTE_REVISAR_S: '1', AP_DIBUJANTE_ESPERAS_S: '2,2,600' })
  const { base, clave, datos } = srv
  let b
  const api = async (ruta, init = {}) => (await fetch(base + ruta, { ...init, headers: { 'X-Clave': clave, 'Content-Type': 'application/json', ...(init.headers ?? {}) } })).json()
  const espera = (ms) => new Promise((x) => setTimeout(x, ms))
  const hasta = async (f, ms = 120000) => { const fin = Date.now() + ms; while (Date.now() < fin) { const r = await f(); if (r) return r; await espera(500) } return null }
  const cambiar = async (placa, c) => { const x = (await api('/catalogo')).unidades.find((v) => v.placa === placa); await api(`/catalogo/${placa}`, { method: 'PUT', body: JSON.stringify({ ...x, ...c }) }) }
  /** Direcciones de todo lo vigente: la dirección lleva el resumen del contenido, así que si no cambia, no se rehízo. */
  const piezas = async () => { const [p, c] = [await api('/catalogo/pdfs'), await api('/catalogo')]; return { general: p.general?.url, fichas: Object.fromEntries(Object.entries(p.fichas).map(([k, v]) => [k, v.url])), fotos: Object.fromEntries(Object.entries(c.tarjetas).map(([k, v]) => [k, v.url])), servidor: p.servidor } }
  const alDia = async () => { const x = await piezas(); return x.servidor?.estado === 'alDia' && x.general && x }
  /** Espera a que termine la vuelta que empieza con este cambio (la hora de la última cambia). */
  const trasCambiar = async (hacer) => { const antes = (await piezas()).servidor.hecho; await hacer(); return hasta(async () => { const x = await alDia(); return x && x.servidor.hecho !== antes && x }) }
  const perfil = path.join(path.dirname(datos), 'navegador-perfil')
  /** Procesos de Chrome del servidor (los de su perfil), con su línea de comandos. */
  const listar = () => execFileSync('powershell', ['-NoProfile', '-Command', `Get-CimInstance Win32_Process -Filter "Name='chrome.exe'" | Where-Object { $_.CommandLine -like '*navegador-perfil*' -and $_.CommandLine -like '*${path.basename(path.dirname(datos))}*' } | ForEach-Object { "$($_.ProcessId)|$($_.CommandLine)" }`], { encoding: 'utf8' }).split(/\r?\n/).filter(Boolean)
  const suyos = () => { for (let i = 0; ; i++) try { return listar() } catch (e) { if (i === 3) throw e } } // Windows a veces no contesta con la PC ocupada
  const todasMenos = (a, x, menos) => Object.keys(a).filter((k) => k !== menos).every((k) => a[k] === x[k])
  try {
    if (process.platform !== 'win32') throw new Error('esta prueba mira los procesos con PowerShell: corre en la PC')
    const nav = await navegador(base + '/salud') // solo para inventar fotos: la app NO se abre
    b = nav.b
    const { p, errores } = nav
    const fotos = await fotosDistintas(p, VEHICULOS.length + 1)
    for (const [k, v] of VEHICULOS.entries()) {
      await api(`/catalogo/${v.placa}`, { method: 'PUT', body: JSON.stringify({ ...v, negociable: true, agregado: '2026-12-24T10:00:00.000Z' }) })
      await fetch(`${base}/fotos/${v.placa}`, { method: 'POST', body: fs.readFileSync(fotos[k]), headers: { 'X-Clave': clave, 'Content-Type': 'image/jpeg' } })
    }

    // 0. Antes de usar un navegador, el comando del teléfono comprueba que abra páginas
    const probar = (ruta) => spawnSync(PYTHON, ['dibujante.py', 'probar', ruta], { cwd: path.join(__dirname, '../../servidor-local'), timeout: 90000 }).status
    exigir(probar(CHROME) === 0 && probar(PYTHON) === 1 && probar('no-existe') === 1, 'el instalador distingue un navegador que abre páginas de uno que no')

    // 1. Sin el horario ni las ventajas no dibuja a medias: lo dice y espera (una app anterior no los manda)
    await api('/catalogo/negocio', { method: 'PUT', body: JSON.stringify(NEGOCIO) })
    await espera(6000)
    const sin = await piezas()
    exigir(sin.servidor?.estado === 'sinDatos' && sin.servidor.solo === false && !sin.general && !suyos().length, `sin tu horario y tus ventajas no dibuja nada a medias («${sin.servidor?.texto.slice(0, 80)}…»)`)

    // 2. Con ellos, sin que nadie abra la app
    await api('/catalogo/negocio', { method: 'PUT', body: JSON.stringify({ ...NEGOCIO, horario: HORARIO, ventajas: VENTAJAS }) })
    const abierto = await hasta(async () => { const l = suyos(); return l.length ? l : null }, 30000)
    // Quieto de verdad: el encuadre de las fotos recién subidas se analiza aparte y, si llega después, hace otra vuelta con razón
    const x1 = await hasta(async () => { const a = await alDia(); if (!a) return null; await espera(5000); const x = await alDia(); return x && x.servidor.hecho === a.servidor.hecho && x })
    if (!x1) throw new Error(`no quedó al día: ${JSON.stringify((await piezas()).servidor)}`)
    const vigentes = VEHICULOS.filter((v) => v.estado !== 'vendido').map((v) => v.placa).sort(), disponibles = VEHICULOS.filter((v) => v.estado === 'disponible').map((v) => v.placa).sort()
    exigir(!!x1.general && JSON.stringify(Object.keys(x1.fichas).sort()) === JSON.stringify(vigentes) && JSON.stringify(Object.keys(x1.fotos).sort()) === JSON.stringify(disponibles),
      `sin abrir la app: el general, ${Object.keys(x1.fichas).length} fichas (también la del reservado, no la del vendido) y ${Object.keys(x1.fotos).length} fotos con precio`)
    const general = Buffer.from(await (await fetch(base + x1.general)).arrayBuffer())
    exigir(hojas(general) === 4, `el general trae la portada y los 3 carros disponibles, sin la moto, el reservado ni el vendido (${hojas(general)} hojas)`)
    const suClave = JSON.parse(fs.readFileSync(path.join(path.dirname(datos), 'navegador-clave.json'), 'utf8')).clave
    exigir(!!abierto && todas(abierto, (l) => !l.includes(clave) && !l.includes(suClave) && !l.includes('098 765')), 'ni tu clave, ni la suya, ni tu teléfono pasan por la línea de comandos del navegador')
    const vendedores = await api('/catalogo/vendedores')
    exigir(suClave !== clave && vendedores.length === 1 && vendedores[0].nombre === 'PC catálogo' && vendedores[0].delServidor === true, 'no usa tu clave: tiene la suya de vendedor, «PC catálogo», y se ve en «Vendedores»')
    let quedan = []
    exigir(await hasta(async () => !(quedan = suyos()).length, 10000) === true, `al terminar cierra el navegador: no queda nada abierto${quedan.length ? ` (${quedan.map((l) => l.match(/--type=([\w-]+)/)?.[1] ?? 'principal').join(', ')}; ${JSON.stringify((await piezas()).servidor)})` : ''}`)
    exigir(JSON.stringify(Object.keys((await api('/catalogo')).negocio).sort()) === '["asesor","nombre","telefono","ubicacion"]', 'Órbita recibe los datos del negocio de siempre, nada más')

    // 3. Solo rehace lo que cambió
    const x2 = await trasCambiar(() => cambiar('TST0701', { precio: 7990 }))
    exigir(!!x2 && x2.general !== x1.general && x2.fichas.TST0701 !== x1.fichas.TST0701 && x2.fotos.TST0701 !== x1.fotos.TST0701 && todasMenos(x1.fichas, x2.fichas, 'TST0701') && todasMenos(x1.fotos, x2.fotos, 'TST0701'),
      'cambia un precio: rehace el general, su ficha y su foto con precio; las demás no se tocan')
    // A la vez, la actualización diaria consulta otro: el SRI contesta lo mismo con otro código, y su ficha no se rehace
    const x3 = await trasCambiar(async () => { await cambiar('TST0701', { consulta: oficial(99, '14') }); await cambiar('TST0702', { color: 'Plateado' }) })
    exigir(!!x3 && x3.general !== x2.general && x3.fichas.TST0702 !== x2.fichas.TST0702 && todasMenos(x2.fichas, x3.fichas, 'TST0702') && JSON.stringify(x3.fotos) === JSON.stringify(x2.fotos),
      'corrige un color: rehace el general y su ficha (antes quedaban con el color viejo); ni la foto con precio, que no lo lleva, ni la ficha que solo se volvió a consultar se tocan')
    const x4 = await trasCambiar(async () => {
      const f = await (await fetch(`${base}/fotos/TST0703`, { method: 'POST', body: fs.readFileSync(fotos.at(-1)), headers: { 'X-Clave': clave, 'Content-Type': 'image/jpeg' } })).json()
      const ids = (await api('/catalogo')).fotos.TST0703.map((x) => x.id)
      await api('/fotos/TST0703/orden', { method: 'PUT', body: JSON.stringify({ ids: [f.id, ...ids.filter((i) => i !== f.id)] }) })
    })
    exigir(!!x4 && x4.general !== x3.general && x4.fichas.TST0703 !== x3.fichas.TST0703 && x4.fotos.TST0703 !== x3.fotos.TST0703, 'otra foto pasa a ser la principal: rehace el general, su ficha y su foto con precio')
    const x5 = await trasCambiar(() => cambiar('TS706T', { precio: 1850 }))
    exigir(!!x5 && x5.general === x4.general && x5.fichas.TS706T !== x4.fichas.TS706T && x5.fotos.TS706T !== x4.fotos.TS706T, 'cambia una moto: su ficha y su foto; el general, donde no sale, sigue igual')
    const x6 = await trasCambiar(() => cambiar('TST0702', { estado: 'reservado' }))
    exigir(!!x6 && x6.general !== x5.general && x6.fichas.TST0702 !== x5.fichas.TST0702 && !x6.fotos.TST0702, 'se reserva un carro: el general sale sin él y su ficha queda al día para Órbita')

    // 4. Lo que no se ve no lo despierta
    const quieto = (await piezas()).servidor.hecho
    await cambiar('TST0705', { decirVendido: true })
    await cambiar('TST0705', { precio: 6500 })
    await cambiar('TST0701', { actualizado: '2026-12-24T23:00:00.000Z' })
    await espera(8000)
    const x7 = await piezas()
    exigir(x7.servidor.hecho === quieto && x7.servidor.estado === 'alDia' && !suyos().length, 'un vendido que cambia, o guardar sin cambiar nada, no lo despierta')

    // 5. El teléfono del dueño, con la app abierta, no lo repite
    const subidas = []
    let revisadas = 0 // vueltas de la página oculta de la app: sin ellas, «no subió nada» no demostraría nada
    p.on('request', (r) => { if (new URL(r.url()).pathname === '/catalogo/pdfs' && /orbita=1/.test(r.frame()?.url() ?? '')) revisadas++ })
    p.on('request', (r) => { if (r.method() === 'PUT' && /\/(pdf|ficha|tarjeta)$/.test(new URL(r.url()).pathname)) subidas.push(r.url()) })
    await p.evaluate((x) => {
      localStorage.setItem('ap.servidor', JSON.stringify({ url: x.base, clave: x.clave }))
      localStorage.setItem('ap.perfil', JSON.stringify({ nombre: x.n.asesor, telefono: '0987654321', estiloTelefono: 'puntos', horario: x.horario }))
      localStorage.setItem('ap.ajustes', JSON.stringify({ ubicacion: x.n.ubicacion, beneficios: x.ventajas.map((texto, i) => ({ id: String(i), texto, activo: true })) }))
      localStorage.setItem('ap.vista', 'crear')
    }, { base, clave, n: NEGOCIO, horario: HORARIO, ventajas: VENTAJAS })
    await p.goto(base + '/AutoPublicador/', { waitUntil: 'networkidle0' })
    await espera(12000)
    exigir(!subidas.length && !revisadas && !(await p.$('iframe')) && !(await p.$('.falta-pdf')), 'con la app abierta en el teléfono, ella no dibuja ni sube nada: lo hace el servidor')

    // 6. Se apaga quitándole el acceso: el servidor lo respeta, la app toma el relevo, y lo que el servidor hizo vale igual para ella
    await api(`/catalogo/vendedores/${vendedores[0].id}`, { method: 'DELETE' })
    const apagado = await hasta(async () => { const x = await piezas(); return x.servidor.estado === 'apagado' && x }, 15000)
    await p.reload({ waitUntil: 'networkidle0' })
    await hasta(async () => revisadas > 0, 30000)
    await espera(12000)
    exigir(!!apagado && !apagado.servidor.solo && revisadas > 0 && !subidas.length, 'le quitas el acceso y se apaga; la app toma el relevo y no repite lo que el servidor ya hizo: dibujan exactamente lo mismo')
    await cambiar('TST0701', { precio: 7800 })
    const porLaApp = await hasta(async () => { const x = await piezas(); return x.general && x.fichas.TST0701 && x.fotos.TST0701 && x }, 120000)
    exigir(!!porLaApp && subidas.length >= 3 && !suyos().length, `apagado, un cambio lo rehace la app abierta (${subidas.length} subidas) y no el servidor`)
    // Se vuelve a encender desde el catálogo
    await p.goto(base + '/AutoPublicador/catalogo/', { waitUntil: 'networkidle0' })
    await hasta(() => p.evaluate(() => { const d = document.querySelector('.automatizacion'); if (d && !d.open) d.querySelector('summary').click(); return !!d }), 15000)
    const enVendedores = await hasta(() => p.evaluate(() => { const d = document.querySelector('.vendedores'); if (d && !d.open) d.querySelector('summary').click(); const t = d?.textContent ?? ''; return /Sin acceso: PC catálogo/.test(t) && t }), 15000)
    const boton = await hasta(() => p.evaluate(() => { const x = [...document.querySelectorAll('.automatizacion button')].find((y) => y.textContent === 'Volver a encenderlo'); x?.click(); return !!x }), 15000)
    const x8 = boton && await hasta(async () => { const x = await piezas(); return x.servidor.solo && x.servidor.estado === 'alDia' && x }, 60000)
    await p.reload({ waitUntil: 'networkidle0' })
    const deNuevo = await hasta(() => p.evaluate(() => { const d = document.querySelector('.vendedores'); if (d && !d.open) d.querySelector('summary').click(); return /PC catálogo la usa el servidor para rehacer solo el catálogo/.test((d?.textContent ?? '').replace(/\s+/g, ' ')) }), 15000)
    exigir(!!x8 && !!enVendedores && !!deNuevo, 'se vuelve a encender con un botón en «Fotos automáticas» y sigue solo; en «Vendedores» se ve para qué es esa clave')

    // 7. Si falla siempre: queda el anterior, lo dice y no insiste sin parar
    await p.goto(base + '/salud')
    const vivo = setInterval(() => { for (const l of suyos()) try { process.kill(+l.split('|')[0]) } catch { /* ya no está */ } }, 400)
    const g8 = (await piezas()).general
    await cambiar('TST0703', { precio: 4100 })
    const mal = await hasta(async () => { const x = await api('/catalogo/pdfs?anterior=1'); return x.servidor.estado === 'fallido' && x }, 90000)
    clearInterval(vivo)
    await p.goto(base + '/AutoPublicador/catalogo/', { waitUntil: 'networkidle0' })
    const aviso = await hasta(() => p.evaluate(() => document.querySelector('.catalogo-no-rehecho')?.textContent ?? ''), 15000)
    exigir(!!mal && !mal.servidor.solo && mal.general?.vigente === false && mal.general.url === g8 && /se cerró solo/.test(mal.servidor.texto) && /Queda el anterior/.test(aviso ?? ''),
      `si el navegador se cae una y otra vez, queda el anterior y se avisa con el motivo («${(aviso ?? '').slice(0, 120)}…»)`)
    await p.goto(base + '/AutoPublicador/', { waitUntil: 'networkidle0' })
    const enInicio = await hasta(() => p.evaluate(() => { const t = document.querySelector('.falta-pdf')?.textContent ?? ''; return /El servidor no pudo rehacer el catálogo/.test(t) && t }), 30000)
    const relevo = await hasta(async () => (await piezas()).general, 90000)
    exigir(!!enInicio && !!relevo, 'también lo dice al abrir AutoPublicador, y mientras está abierto lo arma él: Órbita vuelve a tener su catálogo')
    if (errores.length) throw new Error(`errores en la página: ${errores.join(' | ')}`)
  } catch (e) {
    fallar(e)
  } finally {
    await b?.close()
    await srv.cerrar()
  }
  terminar()
})()
