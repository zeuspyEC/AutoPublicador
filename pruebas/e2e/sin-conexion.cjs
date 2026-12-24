// Modo sin conexión de punta a punta, con dos «teléfonos» (navegadores aislados) y un servidor del negocio de prueba:
//  1) El teléfono A pierde la señal: sigue viendo el catálogo (copia guardada) y trabaja; lo cambiado queda «por subir».
//  2) Cierra y vuelve a abrir la app SIN señal: abre igual (la app guardada) y la cola y la copia siguen ahí.
//  3) Mientras, el teléfono B cambia OTRO dato del mismo vehículo y el MISMO dato de otro vehículo.
//  4) Vuelve la señal: la cola se envía sola; lo que no choca se combina (no gana «el último») y el choque se elige dato
//     por dato. Una foto agregada sin señal se sube una sola vez y queda verificada. B ve todo al instante.
//  Además, «Se les puede decir a los clientes que se vendió» (decirVendido) con un servidor atrasado y con dos teléfonos a la vez.
//   node pruebas/e2e/sin-conexion.cjs
const puppeteer = require('puppeteer-core')
const { servidorLocal, fotosDistintas, CHROME, comprobar } = require('./comun.cjs')

const esperar = (ms) => new Promise((r) => setTimeout(r, ms))

;(async () => {
  const s = await servidorLocal(8789)
  const CATALOGO = `${s.base}/AutoPublicador/catalogo/`
  const api = async (ruta, init = {}) => (await fetch(s.base + ruta, { ...init, headers: { 'X-Clave': s.clave, 'Content-Type': 'application/json', ...(init.headers ?? {}) } })).json()
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new' })
  const { exigir, fallar, terminar } = comprobar('sin-conexion', 57)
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
      await el.click(); await el.evaluate((e) => e.select()); await el.type(valor) // reemplaza todo lo que había (sin depender del triple clic)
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
    const abierto = (p, placa) => p.evaluate((pl) => {
      const it = [...document.querySelectorAll('.item-inventario')].find((x) => x.textContent.includes(pl))
      if (it && !it.classList.contains('abierta')) it.querySelector('.item-resumen').click()
    }, placa)
    const tocar = (p, contenedor, texto) => p.evaluate((c, t) => [...document.querySelectorAll(`${c} button`)].find((b) => b.textContent === t)?.click(), contenedor, texto)
    // 7b) «Se les puede decir a los clientes que se vendió» con un servidor atrasado: no parece guardado si no se guardó
    const CASILLERO = '.item-inventario.abierta .decir-vendido input'
    const aviso = (p) => p.$eval('.item-inventario.abierta .decir-vendido .aviso', (x) => x.textContent).catch(() => '')
    const ponerEstado = async (p, valor) => (await p.evaluateHandle(() => [...document.querySelectorAll('.item-inventario.abierta .campos-unidad label')].find((l) => l.querySelector('span')?.textContent === 'Estado').querySelector('select'))).select(valor)
    const vendido = (placa, f = () => true) => enServidor(placa, (u) => u?.estado === 'vendido' && f(u))
    await api('/catalogo/TST0202', { method: 'PUT', body: JSON.stringify(unidad('TST0202', 6000)) })
    exigir(await hasta(A, () => /TST0202/.test(document.querySelector('.inventario')?.textContent ?? '')), 'un vehículo nuevo del equipo aparece en A')
    await A.setRequestInterception(true)
    A.on('request', atrasado)
    await A.reload({ waitUntil: 'networkidle0' })
    await hasta(A, () => [...document.querySelectorAll('.aviso')].some((e) => /versión anterior a esta app/.test(e.textContent)))
    await abierto(A, 'TST0202')
    await ponerEstado(A, 'vendido')
    await A.waitForSelector(CASILLERO)
    await A.click(CASILLERO)
    await esperar(1500)
    exigir(/Aún no se guardó.*hay que actualizarlo/.test(await aviso(A)) && (await textoItem(A, 'TST0202')).includes('Por subir'), 'servidor atrasado: junto al casillero dice que no se guardó y que hay que actualizar el servidor')
    exigir(await enServidor('TST0202', (u) => u.estado === 'disponible' && u.decirVendido === false, 1000), 'y al servidor no le llegó nada')
    A.off('request', atrasado)
    await A.setRequestInterception(false)
    await A.evaluate(() => dispatchEvent(new Event('online')))
    exigir(await vendido('TST0202', (u) => u.decirVendido === true) && await hasta(A, () => !document.querySelector('.item-inventario.abierta .decir-vendido .aviso')), 'al actualizarse el servidor, la marca se envía sola y el aviso se quita')
    // Un servidor 1.17 (contrato 11) contesta «guardado» y descarta la marca: si la app aún no sabía que era anterior, no la da por guardada
    await A.click(CASILLERO)
    await vendido('TST0202', (u) => u.decirVendido === false)
    await A.setRequestInterception(true)
    const descarta = async (q) => {
      const ruta = new URL(q.url()).pathname
      if (ruta === '/salud') return q.respond({ status: 200, contentType: 'application/json', body: '{"ok":true,"version":"1.17.1","contrato":11}' })
      if (q.method() !== 'PUT' || ruta !== '/catalogo/TST0202') return q.continue()
      const { decirVendido: _, ...enviado } = JSON.parse(q.postData())
      const { decirVendido: __, ...guardado } = await api(ruta, { method: 'PUT', body: JSON.stringify(enviado) })
      return q.respond({ status: 200, contentType: 'application/json', body: JSON.stringify(guardado) })
    }
    A.on('request', descarta)
    await A.click(CASILLERO)
    exigir(await hasta(A, () => /hay que actualizarlo/.test(document.querySelector('.item-inventario.abierta .decir-vendido .aviso')?.textContent ?? '')) && await A.$eval(CASILLERO, (x) => x.checked)
      && await enServidor('TST0202', (u) => u.decirVendido === false, 1000), 'si el servidor contesta «guardado» pero descartó la marca, la app lo nota: sigue por subir y lo dice')
    A.off('request', descarta)
    await A.setRequestInterception(false)
    await A.evaluate(() => dispatchEvent(new Event('online')))
    exigir(await vendido('TST0202', (u) => u.decirVendido === true), 'y llega cuando el servidor ya la entiende')
    // Dos teléfonos a la vez: A la quita sin señal y B cambia el color → quedan los dos cambios; A la marca sin señal y B lo devuelve a la venta → sin marca
    await B.evaluate(() => [...document.querySelectorAll('.opciones-filtro label')].find((x) => /Mostrar reservados y vendidos/.test(x.textContent)).querySelector('input').click())
    await abierto(B, 'TST0202')
    await A.setOfflineMode(true)
    await A.click(CASILLERO)
    exigir(await hasta(A, () => /Órbita no lo sabe/.test(document.querySelector('.item-inventario.abierta .decir-vendido .aviso')?.textContent ?? '')), 'sin señal: junto al casillero dice que todavía no llega')
    await escribir(B, 'Color', 'Verde')
    await vendido('TST0202', (u) => u.color === 'Verde')
    await A.setOfflineMode(false)
    await A.evaluate(() => dispatchEvent(new Event('online')))
    exigir(await vendido('TST0202', (u) => u.decirVendido === false && u.color === 'Verde') && !(await A.$('.conflictos')), 'dos teléfonos a la vez: se combinan la marca de A y el color de B')
    await A.setOfflineMode(true)
    await A.click(CASILLERO)
    await esperar(800)
    await ponerEstado(B, 'disponible')
    await enServidor('TST0202', (u) => u.estado === 'disponible')
    await A.setOfflineMode(false)
    await A.evaluate(() => dispatchEvent(new Event('online')))
    exigir(await hasta(A, () => !document.querySelector('.por-subir')) && await enServidor('TST0202', (u) => u.estado === 'disponible' && u.decirVendido === false, 3000)
      && await hasta(A, () => !document.querySelector('.item-inventario.abierta .decir-vendido')), 'A la marca sin saber que B lo devolvió a la venta: queda disponible y sin marca')
    // 8) A, sin señal, quita TST4567 mientras B le cambia el precio: no se quita (no se lleva lo de B); vuelve con lo nuevo y queda en «No aceptados»
    await A.setOfflineMode(true)
    await abierto(A, 'TST4567')
    await tocar(A, '.item-inventario.abierta', 'Quitar del catálogo')
    exigir(await hasta(A, () => ![...document.querySelectorAll('.item-inventario')].some((x) => x.textContent.includes('TST4567'))), 'sin señal: se ve quitado en este teléfono')
    await abierto(B, 'TST4567')
    await escribir(B, 'Precio', '4400')
    exigir(await enServidor('TST4567', (u) => u?.precio === 4400), 'mientras tanto B le cambió el precio')
    await A.setOfflineMode(false)
    await A.evaluate(() => dispatchEvent(new Event('online')))
    exigir(await hasta(A, () => [...document.querySelectorAll('.conflictos')].some((x) => /No aceptados/.test(x.textContent) && /No se quitó/.test(x.textContent)), null, 40000),
      'al volver la señal no se quita: queda en «No aceptados» con el motivo')
    exigir(await enServidor('TST4567', (u) => u?.precio === 4400, 3000), 'el servidor conserva el vehículo con el cambio de B')
    exigir(await hasta(A, () => [...document.querySelectorAll('.item-inventario')].some((x) => x.textContent.includes('TST4567') && /\$4\.400/.test(x.textContent))), 'A vuelve a verlo, con el precio de B')
    await tocar(A, '.conflictos', 'Reintentar')
    exigir(await enServidor('TST4567', (u) => u === undefined), '«Reintentar» lo quita (ahora sabiendo lo de B)')
    // Quitados: vuelve con su foto
    await A.click('.papelera summary')
    exigir(await hasta(A, () => /TST4567/.test(document.querySelector('.lista-papelera')?.textContent ?? '')), '«Quitados (últimos 30 días)» lo muestra')
    await tocar(A, '.lista-papelera', 'Devolver al catálogo')
    exigir(await enServidor('TST4567', (u) => u?.precio === 4400), '«Devolver al catálogo» lo trae de vuelta con sus datos')
    exigir(((await api('/catalogo')).fotos.TST4567 ?? []).length === 1, 'y con su foto')
    // 9) A, sin señal, agrega una foto a EJM0890 mientras B lo quita: la foto no se pierde en silencio ni queda suelta en el servidor
    await A.setOfflineMode(true)
    await abierto(A, 'EJM0890')
    const subirA = await A.waitForSelector('.item-inventario.abierta .gestor-fotos input[type=file]')
    await subirA.uploadFile(...(await fotosDistintas(A, 1)))
    await abierto(B, 'EJM0890')
    await tocar(B, '.item-inventario.abierta', 'Quitar del catálogo')
    exigir(await enServidor('EJM0890', (u) => u === undefined), 'B quitó EJM0890')
    await A.setOfflineMode(false)
    await A.evaluate(() => dispatchEvent(new Event('online')))
    exigir(await hasta(A, () => [...document.querySelectorAll('.conflictos')].some((x) => /EJM0890/.test(x.textContent) && /no está en el catálogo/.test(x.textContent)), null, 40000),
      'la foto queda en «No aceptados» con el motivo (sigue en el teléfono)')
    exigir(((await api('/catalogo')).fotos.EJM0890 ?? []).length === 0, 'el servidor no guardó una foto suelta')
    await tocar(A, '.conflictos', 'Descartar')
    exigir(await hasta(A, () => ![...document.querySelectorAll('.conflictos')].some((x) => /EJM0890/.test(x.textContent))), '«Descartar» la saca (recién ahí se borra del teléfono)')
    // 10) Sin señal: dos fotos nuevas y la ÚLTIMA se hace principal antes de subirla → al volver, el servidor la tiene primera
    await A.setOfflineMode(true)
    await abierto(A, 'TST4567')
    const subirT = await A.waitForSelector('.item-inventario.abierta .gestor-fotos input[type=file]')
    await subirT.uploadFile(...(await fotosDistintas(A, 2)))
    exigir(await hasta(A, () => document.querySelectorAll('.item-inventario.abierta .miniaturas li').length === 3), 'sin señal: 3 fotos en pantalla (2 por subir)')
    await A.evaluate(() => { const l = document.querySelectorAll('.item-inventario.abierta .miniaturas li'); l[l.length - 1].querySelector('button[aria-label="Hacer principal"]').click() })
    await A.setOfflineMode(false)
    await A.evaluate(() => dispatchEvent(new Event('online')))
    const ordenEnServidor = async () => {
      for (const fin = Date.now() + 45000; Date.now() < fin; await esperar(500)) {
        const f = (await api('/catalogo')).fotos.TST4567 ?? []
        if (f.length === 3 && !(await A.$('.por-subir'))) return f
      }
      return []
    }
    const fs3 = await ordenEnServidor()
    const ultima = fs3.map((f) => f.creado).sort().at(-1)
    exigir(fs3.length === 3 && fs3[0].creado === ultima, '«Hacer principal» de una foto que aún se subía queda en el servidor (es la primera)')
    exigir(!errores.length, `sin errores de página ${errores.join(' | ')}`)
    exigir(Math.max(...await A.evaluate(() => [document.documentElement.scrollWidth, innerWidth])) <= 391, 'sin desborde a 390 px')
  } catch (e) {
    fallar(e)
  } finally {
    await b.close()
    await s.cerrar()
  }
  terminar()
})()
