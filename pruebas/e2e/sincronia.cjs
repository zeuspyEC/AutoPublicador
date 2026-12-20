// Ecosistema sincronizado: el catálogo y AutoPublicador abiertos a la vez (como dos pestañas del teléfono) con la MISMA
// placa real. Corrige el cilindraje y el precio en el catálogo → llegan a la publicación (con la rebaja anunciada);
// cambia el precio en la publicación → llega al catálogo; cambia el kilometraje en el catálogo → llega a la publicación.
// También: títulos por tipo (todos con precio y número), equipamiento y etiquetas separados por comas, y el bloque de
// etiquetas separado del precio y de los pagos.      node pruebas/e2e/sincronia.cjs [--url ...]
const path = require('path')
const { abrirApp, navegador, clic, placa, SALIDA, comprobar, todas } = require('./comun.cjs')
const AUTO = placa('MCW0516') // en vivo: la real de referencias/privado/placas.json

;(async () => {
  const app = await abrirApp()
  const { b, p, errores } = await navegador(app.url) // AutoPublicador
  const { exigir, fallar, terminar } = comprobar('sincronia', 33)
  const espera = (ms) => new Promise((r) => setTimeout(r, ms))
  const esperar = (pg, f, arg, ms = 20000) => pg.waitForFunction(f, { timeout: ms, polling: 200 }, arg).then(() => true, () => false)
  const valorCampo = (etq) => p.evaluate((etq) => [...document.querySelectorAll('.form-vehiculo label.campo')].find((l) => l.querySelector('span')?.textContent.startsWith(etq))?.querySelector('input')?.value ?? '', etq)
  // Vacía el campo de verdad antes de escribir (el triple clic a veces no alcanza a seleccionar si la página aún se acomoda,
  // y lo escrito quedaba pegado a lo anterior: «3790» + «3690»)
  const escribir = async (pg, selector, texto) => {
    await pg.bringToFront(); await pg.focus(selector)
    await pg.$eval(selector, (el) => el.select())
    await pg.keyboard.press('Backspace')
    if (await pg.$eval(selector, (el) => el.value) !== '') throw new Error(`no se pudo vaciar ${selector}`)
    await pg.type(selector, texto)
  }
  const q = await b.newPage() // Catálogo
  await q.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
  q.on('pageerror', (e) => errores.push('catálogo: ' + e.message))
  try {
    p.on('dialog', (d) => d.accept())
    await q.goto(app.url.replace(/\/?$/, '/') + 'catalogo/', { waitUntil: 'networkidle0' })

    // 1) Catálogo: placa real, corrección del cilindraje y rebaja de precio
    await q.type('#lista-placas', `${AUTO} -> 3.990`)
    await q.evaluate(() => [...document.querySelectorAll('button')].find((x) => x.textContent.startsWith('Agregar 1')).click())
    exigir(await esperar(q, () => /agregado|consultadas/.test(document.body.textContent), null, 120000), 'catálogo: placa agregada con sus datos oficiales')
    await q.evaluate(() => document.querySelector('.item-resumen').click())
    await q.waitForSelector('.ficha-unidad')
    exigir(await q.evaluate(() => document.querySelectorAll('.ficha-unidad input').length === 8), 'catálogo: la ficha tiene 8 datos corregibles (marca, modelo, año, cilindraje, carrocería, puertas, tracción, país)')
    await escribir(q, 'input[aria-label="Corregir cilindraje"]', '1600')
    exigir(await esperar(q, () => [...document.querySelectorAll('.h-tecnica div')].some((d) => d.textContent === 'Cilindraje1.6 L')), 'catálogo: el cilindraje escrito «1600» sale en el PDF como «1.6 L»')
    await escribir(q, 'input[aria-label="Precio"]', '3790')
    await q.evaluate(() => document.activeElement.blur())
    exigir(await esperar(q, () => document.querySelector('.item-antes')?.textContent === '$3.990' && document.querySelector('.h-antes')?.textContent.includes('$3.990')), 'catálogo: bajó de $3.990 a $3.790 → «Antes $3.990» en la lista y en la hoja del PDF')
    await q.screenshot({ path: path.join(SALIDA, 'sincronia-catalogo.png'), fullPage: false })

    // 2) AutoPublicador con la misma placa: trae el precio, la rebaja y el cilindraje del catálogo
    await p.bringToFront()
    await p.type('textarea.entrada', 'excelente estado, llantas nuevas')
    await p.type('.campo.placa input', AUTO)
    await clic(p, 'button', 'Generar publicación')
    exigir(await esperar(p, () => /SRI · placa/.test(document.body.innerText), null, 90000), 'AutoPublicador: consulta de la placa lista')
    await espera(1500)
    exigir(await valorCampo('Precio ($)') === '3790' && await valorCampo('Precio anterior') === '3990', 'AutoPublicador: precio $3.790 y precio anterior $3.990 llegaron del catálogo')
    exigir(await valorCampo('Motor') === '1.6', 'AutoPublicador: el cilindraje corregido en el catálogo llegó como motor 1.6')
    exigir(await p.evaluate(() => /Bajó de precio: antes \$3\.990 → ahora \$3\.790/.test(document.body.innerText)), 'AutoPublicador: avisa la rebaja junto al formulario')
    // Abre en «⭐ Recomendados» (v0.40): se revisan todos
    await p.evaluate(() => [...document.querySelectorAll('.grupos-titulo .pestana')].find((x) => x.textContent.startsWith('Todos')).click()); await espera(150)
    const titulos = await p.evaluate(() => [...document.querySelectorAll('.texto-titulo')].map((x) => x.value))
    exigir(titulos.length >= 40, `AutoPublicador: ${titulos.length} títulos`)
    exigir(todas(titulos, (t) => t.includes('$3.790') && t.endsWith('0987.654.321')), 'todos los títulos llevan el precio y el número')
    exigir(/BAJÓ DE PRECIO.*ANTES \$3\.990.*AHORA \$3\.790/.test(titulos[0]), 'el primer título anuncia la rebaja')
    const grupos = await p.evaluate(() => [...document.querySelectorAll('.grupos-titulo .pestana')].map((x) => x.textContent))
    exigir(grupos.length >= 12 && grupos.some((g) => g.startsWith('Remate')) && grupos.some((g) => g.startsWith('Llévate')), `pestañas por tipo de título: ${grupos.join(' | ')}`)
    await p.evaluate(() => [...document.querySelectorAll('.grupos-titulo .pestana')].find((x) => x.textContent.startsWith('Remate')).click())
    await espera(200)
    exigir(await p.evaluate(() => document.querySelectorAll('.texto-titulo').length === 4 && [...document.querySelectorAll('.texto-titulo')].every((t) => /REMAT/.test(t.value))), 'la pestaña «Remate» muestra sus 4 variaciones')
    await p.evaluate(() => [...document.querySelectorAll('.grupos-titulo .pestana')].find((x) => x.textContent.startsWith('Todos')).click())
    const desc = await p.evaluate(() => document.querySelector('.descripcion textarea').value)
    exigir(desc.includes('❌ Antes: $3.990') && desc.includes('✅ AHORA: $3.790'), 'la primera descripción es «¡Bajó de precio!»')

    // 3) Precio editado en AutoPublicador → llega al catálogo (conserva el precio original como «antes»)
    await escribir(p, 'input[aria-label="Precio"]', '3690')
    await espera(1200)
    await q.bringToFront()
    exigir(await esperar(q, () => document.querySelector('.item-precio')?.textContent.includes('$3.690') && document.querySelector('.item-antes')?.textContent === '$3.990'), 'catálogo: el precio cambiado en AutoPublicador llegó al instante ($3.690, antes $3.990)')

    // 4) Kilometraje en el catálogo → llega a la publicación abierta
    await escribir(q, '.editor-unidad input[inputmode="numeric"]:not([aria-label])', '123456')
    await espera(1200)
    await p.bringToFront()
    exigir(await esperar(p, () => [...document.querySelectorAll('.form-vehiculo label.campo')].find((l) => l.textContent.startsWith('Kilometraje'))?.querySelector('input').value === '123456'), 'AutoPublicador: el kilometraje escrito en el catálogo llegó al instante')

    // 5) Equipamiento y etiquetas con comas: cada uno por separado; el bloque de etiquetas no queda pegado
    await p.type('input[aria-label="Agregar equipamiento"]', 'aros de lujo,sensores de parqueo; alarma')
    await p.keyboard.press('Enter'); await espera(300)
    const chips = await p.evaluate(() => [...document.querySelectorAll('.form-vehiculo .chip.activo')].map((x) => x.textContent.replace(' ✕', '').trim()))
    exigir(['Aros de lujo', 'Sensores de parqueo', 'Alarma'].every((c) => chips.includes(c)), `equipamiento separado en chips: ${chips.join(' | ')}`)
    await p.type('input[aria-label="Nueva etiqueta"]', 'único dueño, recién pintado')
    await p.keyboard.press('Enter'); await espera(300)
    const casillas = await p.evaluate(() => [...document.querySelectorAll('.casillas .casilla')].filter((c) => c.querySelector('input:checked')).map((c) => c.textContent.replace('✕', '').trim()))
    exigir(casillas.includes('Único dueño') && casillas.includes('Recién pintado'), `dos etiquetas separadas y marcadas: ${casillas.join(' | ')}`)
    const descripciones = await p.evaluate(async () => {
      const o = []
      for (const t of document.querySelectorAll('.pestanas:not(.grupos-titulo) .pestana')) { t.click(); await new Promise((r) => setTimeout(r, 60)); o.push(document.querySelector('.descripcion textarea').value) }
      return o
    })
    const pegadas = descripciones.filter((d) => { const ls = d.split('\n'); const i = ls.findIndex((l) => l.startsWith('🏷️')); return i > 0 && ls[i - 1] !== '' })
    exigir(descripciones.length >= 12 && !pegadas.length, `en las ${descripciones.length} descripciones las etiquetas van en su propio bloque (separado por una línea en blanco)`)
    await clic(p, 'nav button', 'Respuestas'); await espera(300)
    const ofrece = await p.evaluate(() => [...document.querySelectorAll('.comentarios li')].find((l) => l.textContent.startsWith('Lo que ofrece'))?.querySelector('p').textContent ?? '')
    exigir(/aros de lujo · sensores de parqueo · alarma/.test(ofrece) && /único dueño · recién pintado/.test(ofrece), 'respuesta «Lo que ofrece» con espacios y separadores entre cada característica')
    await clic(p, 'nav button', 'Crear'); await espera(200)

    // 6) Guardada en el historial: un cambio de precio en el catálogo también la actualiza
    await clic(p, 'button', 'Guardar en el historial'); await espera(300)
    await escribir(q, 'input[aria-label="Precio"]', '3590')
    await q.evaluate(() => document.activeElement.blur())
    await espera(1500)
    const guardada = await p.evaluate(() => JSON.parse(localStorage.getItem('ap.historial'))[0])
    exigir(guardada.vehiculo.precio === '3590' && guardada.titulo.includes('$3.590'), 'historial: la publicación guardada tomó el precio nuevo del catálogo y su título se rehízo')

    // 7) Líneas escritas a mano DENTRO de la descripción: siguen enteras y en su propia línea cuando cambian los datos
    await p.bringToFront()
    await p.evaluate(() => [...document.querySelectorAll('.pestanas:not(.grupos-titulo) .pestana')].find((x) => x.textContent.startsWith('Completa')).click())
    await espera(150)
    await p.evaluate(() => {
      const t = document.querySelector('.descripcion textarea')
      const ls = t.value.split('\n'), i = ls.findIndex((l) => /Kilometraje|Año/.test(l))
      ls.splice(i + 1, 0, '✅ Llantas nuevas', '✅ Aros de lujo 17"', '✅ Sensores de parqueo')
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(t, ls.join('\n'))
      t.dispatchEvent(new Event('input', { bubbles: true }))
    })
    await espera(300)
    await escribir(p, 'input[aria-label="Precio"]', '3490'); await espera(400)
    await p.evaluate(() => { const i = [...document.querySelectorAll('.form-vehiculo label.campo')].find((l) => l.textContent.startsWith('Color')).querySelector('input'); i.focus() })
    await p.keyboard.type('Rojo'); await espera(500)
    const conMias = (await p.evaluate(() => document.querySelector('.descripcion textarea').value)).split('\n')
    if (process.env.VER) console.log(conMias.join(' ¶ '))
    const k = conMias.indexOf('✅ Llantas nuevas')
    exigir(k > 0 && conMias[k + 1] === '✅ Aros de lujo 17"' && conMias[k + 2] === '✅ Sensores de parqueo' && !conMias.some((l) => /\S ✅ Llantas nuevas/.test(l)), 'mis líneas escritas en la descripción siguen enteras, juntas y en su propia línea')
    exigir(conMias.some((l) => l.includes('$3.490')) && conMias.some((l) => /Color: Rojo/.test(l)), 'y los datos nuevos (precio y color) sí se actualizaron')

    // 8) Botón «Copiar»: confirma sin cambiar de tamaño
    const medir = () => p.evaluate(() => { const b = [...document.querySelectorAll('button.copiar')].find((x) => x.textContent.startsWith('Copiar descripción')); const r = b.getBoundingClientRect(); return { w: Math.round(r.width), h: Math.round(r.height), c: b.className } })
    const b0 = await medir()
    await p.evaluate(() => [...document.querySelectorAll('button.copiar')].find((x) => x.textContent.startsWith('Copiar descripción')).click()); await espera(450)
    const b1 = await medir()
    exigir(/\bok\b/.test(b1.c) && b0.w === b1.w && b0.h === b1.h, `«Copiar descripción» confirma en verde sin cambiar de tamaño (${b0.w}×${b0.h} → ${b1.w}×${b1.h})`)

    // 9) Avisos: una placa sin datos en el catálogo → la campana avisa y se completa desde ahí (llega al catálogo)
    await q.bringToFront()
    await q.type('#lista-placas', 'XXX0000 -> 1.500')
    await q.evaluate(() => [...document.querySelectorAll('button')].find((x) => x.textContent.startsWith('Agregar 1')).click())
    exigir(await esperar(q, () => document.querySelector('.avisos-catalogo summary')?.textContent.includes('datos importantes'), null, 90000), 'catálogo: avisa los vehículos con datos importantes por completar')
    await p.bringToFront()
    exigir(await esperar(p, () => /Por completar/.test(document.querySelector('.campana')?.textContent ?? '')), 'AutoPublicador: la campana muestra cuántos vehículos tienen datos por completar')
    exigir(await esperar(p, () => /por completar|falta/i.test(document.querySelector('.aviso-flotante')?.textContent ?? ''), null, 5000), 'AutoPublicador: aviso flotante al llegar un vehículo con datos faltantes')
    await p.click('.campana'); await p.waitForSelector('.lista-pendientes')
    const enPanel = await p.evaluate(() => [...document.querySelectorAll('.lista-pendientes > li')].find((l) => l.textContent.includes('XXX0000'))?.textContent ?? '')
    exigir(/cilindraje/.test(enPanel) && /precio/.test(enPanel) === false, 'el aviso de XXX0000 pide cilindraje (y no el precio, que sí tiene)')
    await p.evaluate(() => { const li = [...document.querySelectorAll('.lista-pendientes > li')].find((l) => l.textContent.includes('XXX0000')); li.querySelector('input[aria-label="Cilindraje"]').focus() })
    await p.keyboard.type('1,5'); await p.keyboard.press('Enter'); await espera(800)
    await q.bringToFront()
    exigir(await esperar(q, () => [...document.querySelectorAll('.h-ficha')].some((h) => h.textContent.includes('XXX0000') && h.textContent.includes('Cilindraje1.5 L'))), 'el cilindraje escrito en el aviso de AutoPublicador llegó al catálogo y al PDF (1.5 L)')
    await p.bringToFront()
    exigir(await p.evaluate(() => { const li = [...document.querySelectorAll('.lista-pendientes > li')].find((l) => l.textContent.includes('XXX0000')); return !!li && !/Falta:[^]*cilindraje/.test(li.querySelector('.ayuda').textContent) }), 'el aviso ya no pide el cilindraje')
    await p.screenshot({ path: path.join(SALIDA, 'sincronia-avisos.png') })

    for (const [pg, n] of [[p, 'AutoPublicador'], [q, 'catálogo']]) exigir(await pg.evaluate(() => Math.max(document.documentElement.scrollWidth, innerWidth) <= 391), `${n}: sin desborde horizontal en celular`)
    await p.bringToFront(); await p.evaluate(() => document.querySelector('.form-vehiculo').scrollIntoView()); await p.screenshot({ path: path.join(SALIDA, 'sincronia-app.png') })
    exigir(!errores.length, 'sin errores de consola ' + errores.join(' | '))
  } catch (e) { fallar(e) }
  await b.close(); app.cerrar?.()
  terminar()
})()
