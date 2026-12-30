// Roles del catálogo (v0.43, SEG-10 y CAT-09) de punta a punta, como dos teléfonos reales contra el servidor del negocio de
// prueba: el administrador (la clave de siempre) crea un vendedor desde la app, anota cómo ingresó un vehículo (privado) y ve
// los pagos a dueños; el vendedor abre SU enlace (servido por el propio servidor), no ve lo del administrador, cambia el
// precio, lo marca vendido y elige si Órbita les puede decir a los clientes que se vendió (decirVendido); la bitácora dice quién
// lo hizo; al revocarlo, su teléfono queda fuera al instante.
//   node pruebas/e2e/roles.cjs      (necesita la app compilada: npm run build)
const { abrirApp, navegador, comprobar } = require('./comun.cjs')

const PLACA = 'TST0101'

;(async () => {
  const app = await abrirApp()
  const raiz = app.url.replace(/\/?$/, '/')
  const { base, clave } = app.servidor
  const { b, p, errores } = await navegador(raiz + 'catalogo/')
  p.on('dialog', (d) => d.accept())
  const { exigir, fallar, terminar } = comprobar('roles', 26)
  const esperar = (pg, f, arg, ms = 20000) => pg.waitForFunction(f, { timeout: ms, polling: 200 }, arg).then(() => true, () => false)
  const api = async (ruta, init = {}) => (await fetch(base + ruta, { ...init, headers: { 'X-Clave': clave, 'Content-Type': 'application/json', ...(init.headers ?? {}) } })).json()
  const abrirFicha = (pg) => pg.evaluate((pl) => [...document.querySelectorAll('.item-resumen')].find((x) => x.textContent.includes(pl)).click(), PLACA)
  const campo = (pg, dentro, inicio) => pg.evaluateHandle((d, t) => [...document.querySelectorAll(`${d} label`)].find((l) => l.querySelector('span')?.textContent.startsWith(t))?.querySelector('input, select'), dentro, inicio)
  let q
  try {
    // ---------- administrador ----------
    await api(`/catalogo/${PLACA}`, { method: 'PUT', body: JSON.stringify({ placa: PLACA, precio: 9800, estado: 'disponible', manual: { marca: 'Kia', modelo: 'Rio', anio: '2016' } }) })
    await p.reload({ waitUntil: 'networkidle0' })
    exigir(await esperar(p, () => document.querySelector('.estado-conexion.conectado') && document.querySelector('.vendedores') && document.querySelector('.papelera') && /Datos y auditoría/.test(document.body.textContent)),
      'el administrador ve «Vendedores», «Quitados» y «Datos y auditoría»')

    await p.evaluate(() => { document.querySelector('.vendedores').open = true })
    const nombre = await campo(p, '.vendedores', 'Nombre del vendedor')
    await nombre.type('Juan Pérez')
    await p.evaluate(() => [...document.querySelectorAll('.vendedores button')].find((x) => x.textContent === 'Crear su enlace').click())
    exigir(await esperar(p, () => /#clave=v-/.test(document.querySelector('.enlace-vendedor .texto-enlace')?.textContent ?? '') && /Juan Pérez/.test(document.querySelector('.lista-vendedores')?.textContent ?? '')),
      'crea el vendedor desde la app y muestra su enlace (una sola vez) para mandarlo')
    const enlace = await p.$eval('.enlace-vendedor .texto-enlace', (x) => x.textContent)

    await abrirFicha(p)
    await p.waitForSelector('.item-inventario.abierta .ingreso-privado select')
    await (await campo(p, '.item-inventario.abierta .ingreso-privado', 'Forma de ingreso')).select('consignacion')
    await (await campo(p, '.item-inventario.abierta .ingreso-privado', 'Comisión')).type('300')
    await (await campo(p, '.item-inventario.abierta .ingreso-privado', 'Dueño')).type('Carlos Dueño')
    await p.evaluate(() => [...document.querySelectorAll('.item-inventario.abierta .ingreso-privado button')].find((x) => x.textContent === 'Guardar ingreso').click())
    await esperar(p, () => /Guardado\./.test(document.querySelector('.item-inventario.abierta .ingreso-privado')?.textContent ?? ''))
    const ing = (await api('/catalogo/ingresos')).ingresos[PLACA]
    const catalogo = JSON.stringify(await api('/catalogo'))
    exigir(ing?.forma === 'consignacion' && ing.comision === 300 && ing.dueno === 'Carlos Dueño' && !catalogo.includes('Carlos Dueño'),
      'anota la consignación en la ficha: se guarda aparte, nunca en el catálogo del equipo')

    // ---------- precio mínimo (contrato 15): solo el administrador ----------
    const MINIMO = '.item-inventario.abierta .minimo-privado'
    const botonMinimo = () => p.$eval(`${MINIMO} button`, (x) => x.disabled)
    const casilla = await campo(p, MINIMO, 'Hasta cuánto')
    await casilla.type('9900')
    const alto = await esperar(p, (m) => /No puede ser mayor que el precio/.test(document.querySelector(m).textContent), MINIMO) && await botonMinimo()
    await casilla.click({ clickCount: 3 }); await casilla.type('9111')
    await esperar(p, (m) => !document.querySelector(`${m} button`).disabled, MINIMO)
    await p.click(`${MINIMO} button`)
    const guardado = await esperar(p, (m) => /Guardado\./.test(document.querySelector(m).textContent), MINIMO)
    const conMinimo = await api('/catalogo')
    exigir(alto && guardado && conMinimo.minimos?.[PLACA] === 9111 && !JSON.stringify(conMinimo.unidades).includes('9111'),
      'el administrador anota el precio mínimo: no deja pasar del precio y llega aparte del vehículo')

    // ---------- vendedor: otro teléfono, abre SU enlace ----------
    const ctx = await b.createBrowserContext()
    q = await ctx.newPage()
    q.on('pageerror', (e) => errores.push(e.message))
    q.on('dialog', (d) => d.accept())
    await q.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
    await q.goto(enlace, { waitUntil: 'networkidle0' })
    exigir(await esperar(q, () => document.querySelector('.estado-conexion.conectado') && /Entraste como Juan Pérez \(vendedor\)/.test(document.querySelector('.rol-vendedor')?.textContent ?? '') && !location.hash.includes('clave=')),
      'el vendedor entra con su enlace (la clave se quita de la dirección) y la app le dice con qué rol')
    exigir(await q.evaluate(() => !document.querySelector('.vendedores') && !document.querySelector('.papelera') && !document.querySelector('.pagos-duenos') && !/Datos y auditoría/.test(document.body.textContent)),
      'el vendedor no ve «Vendedores», «Quitados», los pagos a dueños ni «Datos y auditoría»')
    await esperar(q, (pl) => [...document.querySelectorAll('.item-resumen')].some((x) => x.textContent.includes(pl)), PLACA)
    await abrirFicha(q)
    await q.waitForSelector('.item-inventario.abierta .campos-unidad')
    exigir(await q.evaluate(() => !document.querySelector('.item-inventario.abierta .ingreso-privado') && ![...document.querySelectorAll('.item-inventario.abierta button')].some((x) => x.textContent === 'Quitar del catálogo')),
      'en la ficha no puede quitar el vehículo ni ve cómo ingresó')

    const deVendedor = enlace.match(/#clave=([^&]+)/)[1]
    const loQueVe = await (await fetch(`${base}/catalogo`, { headers: { 'X-Clave': decodeURIComponent(deVendedor) } })).json()
    exigir(loQueVe.unidades?.length === 1 && !JSON.stringify(loQueVe).includes('9111') && !(await q.$(MINIMO)) && !(await q.$('.item-inventario.abierta .historia-vehiculo')),
      'el vendedor no ve el precio mínimo ni la historia: ni en la ficha ni en lo que le manda el servidor')

    // ---------- «Para contestar a los clientes» (contrato 15): lo escribe el equipo y lo lee Órbita ----------
    const enServidor = async (f) => {
      for (let n = 0; n < 40; n++) {
        if (f((await api('/catalogo')).unidades.find((x) => x.placa === PLACA))) return true
        await new Promise((r) => setTimeout(r, 500))
      }
      return false
    }
    const PARA = '.item-inventario.abierta .para-contestar'
    await q.click(`${PARA} summary`)
    await (await campo(q, PARA, '¿Tiene aire acondicionado?')).select('mantenimiento')
    await (await campo(q, PARA, '¿Se puede ver?')).select('cita')
    exigir(await (await campo(q, PARA, '¿Prueba de manejo?')).evaluate((x) => x.value) === 'si', 'la prueba de manejo sale en «Sí» sin que nadie la anote')
    await (await campo(q, PARA, '¿Prueba de manejo?')).select('no')
    const agregar = () => q.evaluate((s) => [...document.querySelectorAll(`${s} button`)].find((x) => /Agregar detalle/.test(x.textContent)).click(), PARA)
    await agregar()
    await q.select(`${PARA} .lista-detalles select`, 'golpe')
    await q.type(`${PARA} .lista-detalles input`, 'Parachoques trasero')
    exigir(await enServidor((u) => u?.aire === 'mantenimiento' && u.visita === 'cita' && u.pruebaManejo === 'no' && !('soloContado' in u) && JSON.stringify(u.detalles) === '[{"tipo":"golpe","texto":"Parachoques trasero"}]'),
      'el vendedor anota el aire, si se puede ver, la prueba de manejo y un detalle; lo que no anotó no aparece')
    await agregar()
    await new Promise((r) => setTimeout(r, 1500))
    exigir((await q.$$(`${PARA} .lista-detalles li`)).length === 2 && await enServidor((u) => u?.detalles?.length === 1), 'una fila sin texto se queda en la ficha y no se manda')
    exigir(await esperar(p, (s) => document.querySelector(`${s} .lista-detalles input`)?.value === 'Parachoques trasero' && /4 datos anotados/.test(document.querySelector(`${s} summary`).textContent), PARA), 'el administrador lo ve en su teléfono, en vivo')

    const precio = await q.$('.item-inventario.abierta input[aria-label="Precio"]')
    await precio.click({ clickCount: 3 }); await precio.type('9500')
    await q.evaluate(() => document.activeElement.blur())
    await new Promise((r) => setTimeout(r, 1500))
    await (await campo(q, '.item-inventario.abierta .campos-unidad', 'Estado')).select('vendido')
    exigir(await enServidor((u) => u?.estado === 'vendido' && u.precio === 9500), 'el vendedor cambia el precio y lo marca vendido (llega al servidor)')

    // ---------- «Se les puede decir a los clientes que se vendió» (contrato 12, para Órbita) ----------
    const CASILLERO = '.item-inventario.abierta .decir-vendido input'
    const estado = async (valor) => (await campo(q, '.item-inventario.abierta .campos-unidad', 'Estado')).select(valor)
    exigir(await q.evaluate((c) => {
      const x = document.querySelector(c), estado = [...document.querySelectorAll('.item-inventario.abierta .campos-unidad label')].find((l) => l.querySelector('span')?.textContent === 'Estado')
      return !!x && !x.checked && x.closest('.decir-vendido').previousElementSibling === estado && x.closest('label').textContent.trim() === 'Se les puede decir a los clientes que se vendió'
        && document.getElementById(x.getAttribute('aria-describedby'))?.textContent === 'Sin marcar, Órbita les dice que está reservado'
    }, CASILLERO), 'al venderlo, la ficha sigue abierta y debajo de «Estado» sale el casillero, sin marcar y con su ayuda')
    const antes = (await api('/catalogo')).hasta
    await q.click(CASILLERO)
    exigir(await enServidor((u) => u?.decirVendido === true) && (await api(`/catalogo/cambios?desde=${antes}`)).unidades.some((u) => u.placa === PLACA && u.decirVendido === true),
      'lo marca: se guarda al instante y Órbita lo recibe en /catalogo y en /catalogo/cambios')
    exigir(await esperar(p, (c) => document.querySelector(c)?.checked, CASILLERO), 'el administrador lo ve marcado en su teléfono, en vivo')
    await estado('reservado')
    exigir(await enServidor((u) => u?.estado === 'reservado' && u.decirVendido === false) && !(await q.$(CASILLERO)), 'si deja de estar vendido, el casillero desaparece y la marca se quita')
    await estado('vendido')
    exigir(await enServidor((u) => u?.estado === 'vendido' && u.decirVendido === false) && (await q.$eval(CASILLERO, (x) => x.checked)) === false, 'al venderlo otra vez, nace sin marcar')
    // Con la ficha cerrada sale de la lista como todo vendido; con «Mostrar reservados y vendidos» se abre y se marca
    await q.click(CASILLERO)
    await abrirFicha(q)
    const oculto = await esperar(q, (pl) => ![...document.querySelectorAll('.item-resumen')].some((x) => x.textContent.includes(pl)), PLACA)
    await q.evaluate(() => [...document.querySelectorAll('.opciones-filtro label')].find((x) => /Mostrar reservados y vendidos/.test(x.textContent)).querySelector('input').click())
    await esperar(q, (pl) => [...document.querySelectorAll('.item-resumen')].some((x) => x.textContent.includes(pl)), PLACA)
    await abrirFicha(q)
    exigir(oculto && await esperar(q, (c) => document.querySelector(c)?.checked, CASILLERO), 'cerrada la ficha, el vendido sale de la lista; con «Mostrar reservados y vendidos» se vuelve a abrir y sigue marcado')

    // ---------- administrador: pago al dueño y bitácora ----------
    await p.bringToFront()
    exigir(await esperar(p, () => { const t = document.querySelector('.pagos-duenos')?.textContent ?? ''; return /Carlos Dueño/.test(t) && /\$9\.200/.test(t) && /Pagar el/.test(t) }),
      'al venderse, el administrador ve el pago al dueño: precio − comisión, a pagar a los 40 días')
    const vendidoYa = await api('/catalogo')
    exigir(vendidoYa.recienVendidos?.[0] === PLACA && Date.now() - Date.parse(vendidoYa.unidades[0].vendidoEl) < 600000, 'el servidor selló la fecha de venta y lo da como recién vendido')
    if (!(await p.$('.item-inventario.abierta .historia-vehiculo'))) {
      await p.evaluate(() => { const c = [...document.querySelectorAll('.opciones-filtro label')].find((x) => /Mostrar reservados y vendidos/.test(x.textContent)).querySelector('input'); if (!c.checked) c.click() })
      await esperar(p, (pl) => [...document.querySelectorAll('.item-resumen')].some((x) => x.textContent.includes(pl)), PLACA)
      await abrirFicha(p)
      await p.waitForSelector('.item-inventario.abierta .historia-vehiculo')
    }
    await p.click('.item-inventario.abierta .historia-vehiculo summary')
    exigir(await esperar(p, () => { const t = document.querySelector('.item-inventario.abierta .historia-vehiculo').textContent; return /Precio:.*\$9\.800.*→.*\$9\.500/.test(t) && /Juan Pérez/.test(t) && /Precio mínimo.*9111/.test(t) }),
      'la historia del vehículo muestra la curva del precio, quién hizo cada cosa y el mínimo')
    await p.evaluate(() => { [...document.querySelectorAll('details > summary')].find((x) => x.textContent === 'Datos y auditoría').parentElement.open = true })
    exigir(await esperar(p, () => document.querySelectorAll('.tablero li').length === 6 && /Por atender/.test(document.body.textContent)) && await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'el tablero muestra los seis semáforos y «Por atender», sin desbordar en el celular')
    const bitacora = await (await fetch(`${base}/catalogo/datos/exportar?formato=json&conjunto=eventos`, { headers: { 'X-Clave': clave } })).text()
    exigir(/Juan Pérez/.test(bitacora) && /Administrador/.test(bitacora), 'la bitácora dice quién hizo cada cambio (el vendedor y el administrador)')

    // ---------- revocar: el teléfono del vendedor queda fuera al instante ----------
    await p.evaluate(() => { document.querySelector('.vendedores').open = true })
    await esperar(p, () => [...document.querySelectorAll('.lista-vendedores button')].some((x) => x.textContent === 'Quitar acceso'))
    await p.evaluate(() => [...document.querySelectorAll('.lista-vendedores button')].find((x) => x.textContent === 'Quitar acceso').click())
    await q.bringToFront()
    exigir(await esperar(q, () => document.querySelector('.estado-conexion.clave-incorrecta'), undefined, 30000), 'al quitarle el acceso, su teléfono queda fuera al instante')

    exigir(errores.length === 0, `sin errores en las páginas${errores.length ? `: ${errores.join(' | ')}` : ''}`)
  } catch (e) {
    fallar(e)
  } finally {
    await b.close()
    app.cerrar()
  }
  terminar()
})()
