// Modo sin conexión de punta a punta, con dos «teléfonos» (navegadores aislados) y un servidor del negocio de prueba:
//  1) El teléfono A pierde la señal: sigue viendo el catálogo (copia guardada) y trabaja; lo cambiado queda «por subir».
//  2) Cierra y vuelve a abrir la app SIN señal: abre igual (la app guardada) y la cola y la copia siguen ahí.
//  3) Mientras, el teléfono B cambia OTRO dato del mismo vehículo y el MISMO dato de otro vehículo.
//  4) Vuelve la señal: la cola se envía sola; lo que no choca se combina (no gana «el último») y el choque se elige dato
//     por dato. Una foto agregada sin señal se sube una sola vez y queda verificada. B ve todo al instante.
//   node pruebas/e2e/sin-conexion.cjs
const puppeteer = require('puppeteer-core')
const { servidorLocal, fotosDistintas, CHROME } = require('./comun.cjs')

const esperar = (ms) => new Promise((r) => setTimeout(r, ms))

;(async () => {
  const s = await servidorLocal(8789)
  const CATALOGO = `${s.base}/AutoPublicador/catalogo/`
  const api = async (ruta, init = {}) => (await fetch(s.base + ruta, { ...init, headers: { 'X-Clave': s.clave, 'Content-Type': 'application/json', ...(init.headers ?? {}) } })).json()
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new' })
  const fallos = []
  const exigir = (c, m) => { console.log(c ? 'ok   ' : 'FALLA', m); if (!c) fallos.push(m) }
  const hasta = (p, f, arg, ms = 20000) => p.waitForFunction(f, { timeout: ms, polling: 250 }, arg).then(() => true, () => false)
  const errores = []
  try {
    // Dos vehículos en el servidor (placas inventadas)
    const unidad = (placa, precio) => ({ placa, precio, agregado: '2026-11-29T00:00:00.000Z', version: '', kilometraje: '', color: '', transmision: '', combustible: '',
      destacados: '', deudas: 'aparte', negociable: true, estado: 'disponible' })
    await api('/catalogo/TST4567', { method: 'PUT', body: JSON.stringify(unidad('TST4567', 5000)) })
    await api('/catalogo/EJM0890', { method: 'PUT', body: JSON.stringify(unidad('EJM0890', 3000)) })

    const telefono = async (nombre) => {
      const p = await (await b.createBrowserContext()).newPage()
      p.on('dialog', (d) => d.accept())
      p.on('pageerror', (e) => errores.push(`${nombre}: ${e.message}`))
      await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
      await p.goto(CATALOGO, { waitUntil: 'networkidle0' })
      await p.evaluate((c) => localStorage.setItem('ap.servidor', JSON.stringify(c)), { url: s.base, clave: s.clave })
      await p.reload({ waitUntil: 'networkidle0' })
      return p
    }
    const A = await telefono('A'), B = await telefono('B')
    const conectado = (p) => hasta(p, () => /tiempo real/.test(document.querySelector('.estado-conexion')?.textContent ?? ''))
    exigir(await conectado(A) && await conectado(B), 'los dos teléfonos conectados al servidor del negocio')
    // La app queda guardada en A (para abrirla sin señal)
    exigir(await A.evaluate(() => navigator.serviceWorker.ready.then(() => true)), 'la app queda guardada en el teléfono (trabajador sin conexión activo)')
    await A.reload({ waitUntil: 'networkidle0' })
    await esperar(800)

    const abrir = (p, placa) => p.evaluate((pl) => [...document.querySelectorAll('.item-resumen')].find((x) => x.textContent.includes(pl)).click(), placa)
    const escribir = async (p, etiqueta, valor) => {
      const el = await p.evaluateHandle((e) => [...document.querySelectorAll('.item-inventario.abierta label.campo')].find((l) => l.querySelector('span')?.textContent === e)?.querySelector('input'), etiqueta)
      await el.click({ clickCount: 3 }); await el.type(valor)
      await esperar(900) // se guarda solo tras una pausa al escribir
    }
    const textoItem = (p, placa) => p.evaluate((pl) => [...document.querySelectorAll('.item-inventario')].find((x) => x.textContent.includes(pl))?.textContent ?? '', placa)

    // 1) A sin señal: sigue trabajando
    await A.setOfflineMode(true)
    await abrir(A, 'TST4567')
    await escribir(A, 'Precio', '4800')
    exigir(await hasta(A, () => /Sin conexión/.test(document.querySelector('.estado-conexion')?.textContent ?? '')), 'sin señal: lo dice claro («trabajas con la copia de este teléfono»)')
    exigir(await hasta(A, () => /por subir/.test(document.querySelector('.por-subir')?.textContent ?? '')), 'el cambio queda «por subir» (no se presenta como compartido)')
    exigir((await textoItem(A, 'TST4567')).includes('Por subir'), 'el vehículo cambiado lleva la marca «Por subir»')
    const input = await A.waitForSelector('.item-inventario.abierta .gestor-fotos input[type=file]')
    await input.uploadFile(...(await fotosDistintas(A, 1)))
    exigir(await hasta(A, () => [...document.querySelectorAll('.item-inventario.abierta .estado-foto')].some((e) => e.textContent === 'Por subir')), 'la foto agregada sin señal se ve, marcada «Por subir»')
    await abrir(A, 'TST4567') // cerrar
    await abrir(A, 'EJM0890')
    await escribir(A, 'Precio', '2900')

    // 2) Cerrar y volver a abrir la app sin señal
    await A.reload({ waitUntil: 'domcontentloaded' }).catch(() => {})
    exigir(await hasta(A, () => document.querySelectorAll('.item-inventario').length === 2), 'sin señal, la app vuelve a abrir con el catálogo guardado')
    exigir(await hasta(A, () => /por subir/.test(document.querySelector('.por-subir')?.textContent ?? '')), 'la cola sobrevive a cerrar la app')
    exigir((await textoItem(A, 'TST4567')).includes('$4.800'), 'se ve lo que se cambió sin señal')

    // 3) Mientras tanto, B (con señal) cambia otro dato del mismo vehículo y el mismo dato de otro
    await abrir(B, 'TST4567')
    await escribir(B, 'Color', 'Rojo')
    await abrir(B, 'TST4567')
    await abrir(B, 'EJM0890')
    await escribir(B, 'Precio', '3100')
    await esperar(800)
    exigir((await api('/catalogo')).unidades.find((u) => u.placa === 'EJM0890').precio === 3100, 'el servidor tiene lo de B')

    // 4) Vuelve la señal a A
    await A.setOfflineMode(false)
    await A.evaluate(() => dispatchEvent(new Event('online')))
    exigir(await hasta(A, () => document.querySelector('.conflictos') !== null, null, 40000), 'el dato que cambiaron los dos queda para elegir («Cambios para revisar»)')
    let cat = await api('/catalogo')
    const tst = cat.unidades.find((u) => u.placa === 'TST4567')
    exigir(tst.precio === 4800 && tst.color === 'Rojo', 'datos distintos se combinan: precio de A y color de B (no gana «el último»)')
    exigir((cat.fotos.TST4567 ?? []).length === 1, 'la foto de A llegó una sola vez')
    exigir(await hasta(A, () => !document.querySelector('.item-inventario.abierta .estado-foto') && !/Por subir/.test([...document.querySelectorAll('.item-inventario')].find((x) => x.textContent.includes('TST4567'))?.textContent ?? '')),
      'la foto y el vehículo ya no dicen «Por subir»')
    exigir(cat.unidades.find((u) => u.placa === 'EJM0890').precio === 3100, 'mientras no se elige, queda lo del servidor')
    const filas = await A.$$eval('.tabla-conflicto tbody th', (x) => x.map((e) => e.textContent))
    exigir(filas.includes('Precio'), `el conflicto muestra el dato que tocaron los dos (${filas.join(', ')})`)
    // Elige lo de este teléfono en cada dato en conflicto y guarda
    await A.$$eval('.tabla-conflicto tbody tr', (trs) => trs.forEach((tr) => tr.querySelectorAll('input[type=radio]')[1].click()))
    await A.evaluate(() => [...document.querySelectorAll('.conflictos button')].find((x) => x.textContent === 'Guardar lo elegido').click())
    exigir(await hasta(A, () => !document.querySelector('.conflictos'), null, 20000), 'resuelto: la tarjeta de conflictos desaparece')
    await esperar(800)
    cat = await api('/catalogo')
    exigir(cat.unidades.find((u) => u.placa === 'EJM0890').precio === 2900, 'queda lo elegido (el precio de A)')
    exigir(cat.unidades.length === 2, 'nada duplicado: siguen 2 vehículos')
    exigir(await hasta(B, () => /\$2\.900/.test([...document.querySelectorAll('.item-inventario')].find((x) => x.textContent.includes('EJM0890'))?.textContent ?? '')), 'el otro teléfono lo ve al instante')
    exigir(await hasta(A, () => !document.querySelector('.por-subir')), 'no queda nada por subir')
    const cambios = await api('/cambios?placa=EJM0890')
    exigir(cambios.some((c) => c.tipo === 'conflicto'), 'el conflicto queda en el historial de cambios')
    // 5) El servidor responde pero no puede atender (503, p. ej. reiniciándose al actualizar): el cambio NO se pierde
    await A.setRequestInterception(true)
    const bloquear = (q) => (q.method() === 'PUT' && /\/catalogo\/TST4567$/.test(new URL(q.url()).pathname)
      ? q.respond({ status: 503, contentType: 'application/json', body: '{"error":"El servidor del negocio no está disponible"}' }) : q.continue())
    A.on('request', bloquear)
    await abrir(A, 'TST4567')
    await escribir(A, 'Precio', '4700')
    exigir(await hasta(A, () => /por subir/.test(document.querySelector('.por-subir')?.textContent ?? '')), 'servidor no disponible (503): el cambio queda por subir, no se descarta')
    A.off('request', bloquear)
    await A.setRequestInterception(false)
    exigir(await hasta(A, () => !document.querySelector('.por-subir'), null, 45000), 'cuando el servidor vuelve, el cambio se envía solo')
    exigir((await api('/catalogo')).unidades.find((u) => u.placa === 'TST4567').precio === 4700, 'el servidor recibió el cambio que esperó')
    const enServidor = async (placa, f, ms = 45000) => {
      for (const fin = Date.now() + ms; Date.now() < fin; await esperar(500)) if (f((await api('/catalogo')).unidades.find((u) => u.placa === placa))) return true
      return false
    }
    // 6) Error del servidor con UN vehículo (500): los cambios de los demás pasan igual; ese se conserva y llega después
    await A.setRequestInterception(true)
    const fallaUno = (q) => (q.method() === 'PUT' && /\/catalogo\/TST4567$/.test(new URL(q.url()).pathname)
      ? q.respond({ status: 500, contentType: 'application/json', body: '{"error":"Error interno del servidor"}' }) : q.continue())
    A.on('request', fallaUno)
    await escribir(A, 'Precio', '4600') // TST4567 sigue abierto: su cambio recibe 500
    await abrir(A, 'TST4567')
    await abrir(A, 'EJM0890')
    await escribir(A, 'Precio', '2800')
    exigir(await enServidor('EJM0890', (u) => u.precio === 2800, 20000), 'un error del servidor con un vehículo no frena el cambio de otro')
    exigir(await hasta(A, () => /por subir/.test(document.querySelector('.por-subir')?.textContent ?? '')), 'el cambio que recibió el error se conserva («por subir»)')
    A.off('request', fallaUno)
    await A.setRequestInterception(false)
    exigir(await enServidor('TST4567', (u) => u.precio === 4600), 'y llega solo cuando el servidor lo acepta')
    // 7) Servidor del negocio ATRASADO (contrato menor que el de la app): la cola espera guardada y se avisa; al ponerse al día, se envía
    await A.setRequestInterception(true)
    const atrasado = (q) => (new URL(q.url()).pathname === '/salud'
      ? q.respond({ status: 200, contentType: 'application/json', body: '{"ok":true,"version":"1.0.0","contrato":0}' }) : q.continue())
    A.on('request', atrasado)
    await A.reload({ waitUntil: 'networkidle0' })
    exigir(await hasta(A, () => [...document.querySelectorAll('.aviso')].some((e) => /versión anterior a esta app/.test(e.textContent))), 'servidor atrasado: lo dice claro (no falla en silencio)')
    await abrir(A, 'EJM0890')
    await escribir(A, 'Precio', '2700')
    await esperar(2500)
    exigir((await api('/catalogo')).unidades.find((u) => u.placa === 'EJM0890').precio === 2800 && await A.$('.por-subir') !== null,
      'mientras tanto el cambio espera guardado en el teléfono (no se manda a un servidor que no lo entiende)')
    A.off('request', atrasado)
    await A.setRequestInterception(false)
    await A.evaluate(() => dispatchEvent(new Event('online')))
    exigir(await enServidor('EJM0890', (u) => u.precio === 2700), 'al ponerse al día el servidor, el cambio se envía solo')
    exigir(!errores.length, `sin errores de página ${errores.join(' | ')}`)
    exigir(Math.max(...await A.evaluate(() => [document.documentElement.scrollWidth, innerWidth])) <= 391, 'sin desborde a 390 px')
  } catch (e) {
    exigir(false, `la prueba se detuvo: ${e.message}`)
  } finally {
    await b.close()
    await s.cerrar()
  }
  console.log(fallos.length ? `\n${fallos.length} falla(s)` : '\nTodo bien')
  process.exitCode = fallos.length ? 1 : 0
})()
