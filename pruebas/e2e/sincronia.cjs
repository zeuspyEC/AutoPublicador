// Ecosistema sincronizado: el catálogo y AutoPublicador abiertos a la vez (como dos pestañas del teléfono) con la MISMA
// placa real. Corrige el cilindraje y el precio en el catálogo → llegan a la publicación (con la rebaja anunciada);
// cambia el precio en la publicación → llega al catálogo; cambia el kilometraje en el catálogo → llega a la publicación.
// También: títulos por tipo (todos con precio y número), equipamiento y etiquetas separados por comas, y el bloque de
// etiquetas separado del precio y de los pagos.      node pruebas/e2e/sincronia.cjs [--url ...]
const path = require('path')
const { abrirApp, navegador, clic, SALIDA } = require('./comun.cjs')

;(async () => {
  const app = await abrirApp()
  const { b, p, errores } = await navegador(app.url) // AutoPublicador
  const fallos = []
  const exigir = (c, m) => { console.log(c ? 'ok   ' : 'FALLA', m); if (!c) fallos.push(m) }
  const espera = (ms) => new Promise((r) => setTimeout(r, ms))
  const esperar = (pg, f, arg, ms = 20000) => pg.waitForFunction(f, { timeout: ms, polling: 200 }, arg).then(() => true, () => false)
  const valorCampo = (etq) => p.evaluate((etq) => [...document.querySelectorAll('.form-vehiculo label.campo')].find((l) => l.querySelector('span')?.textContent.startsWith(etq))?.querySelector('input')?.value ?? '', etq)
  const escribir = async (pg, selector, texto) => { await pg.bringToFront(); await pg.click(selector, { clickCount: 3 }); await pg.keyboard.press('Backspace'); await pg.type(selector, texto) }
  const q = await b.newPage() // Catálogo
  await q.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
  q.on('pageerror', (e) => errores.push('catálogo: ' + e.message))
  try {
    p.on('dialog', (d) => d.accept())
    await q.goto(app.url.replace(/\/?$/, '/') + 'catalogo/', { waitUntil: 'networkidle0' })

    // 1) Catálogo: placa real, corrección del cilindraje y rebaja de precio
    await q.type('#lista-placas', 'MCW0516 -> 3.990')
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
    await p.type('.campo.placa input', 'MCW0516')
    await clic(p, 'button', 'Generar publicación')
    exigir(await esperar(p, () => /SRI · placa/.test(document.body.innerText), null, 90000), 'AutoPublicador: consulta de la placa lista')
    await espera(1500)
    exigir(await valorCampo('Precio ($)') === '3790' && await valorCampo('Precio anterior') === '3990', 'AutoPublicador: precio $3.790 y precio anterior $3.990 llegaron del catálogo')
    exigir(await valorCampo('Motor') === '1.6', 'AutoPublicador: el cilindraje corregido en el catálogo llegó como motor 1.6')
    exigir(await p.evaluate(() => /Bajó de precio: antes \$3\.990 → ahora \$3\.790/.test(document.body.innerText)), 'AutoPublicador: avisa la rebaja junto al formulario')
    const titulos = await p.evaluate(() => [...document.querySelectorAll('.texto-titulo')].map((x) => x.value))
    exigir(titulos.length >= 40, `AutoPublicador: ${titulos.length} títulos`)
    exigir(titulos.every((t) => t.includes('$3.790') && t.endsWith('0987.654.321')), 'todos los títulos llevan el precio y el número')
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
    const chips = await p.evaluate(() => [...document.querySelectorAll('.form-vehiculo .chip.activo')].map((x) => x.textContent.replace(' ✕', '')))
    exigir(['Aros de lujo', 'Sensores de parqueo', 'Alarma'].every((c) => chips.includes(c)), `equipamiento separado en chips: ${chips.join(' | ')}`)
    await p.type('input[aria-label="Nueva etiqueta"]', 'único dueño, recién pintado')
    await p.keyboard.press('Enter'); await espera(300)
    const casillas = await p.evaluate(() => [...document.querySelectorAll('.casillas .casilla')].filter((c) => c.querySelector('input:checked')).map((c) => c.textContent.replace('✕', '').trim()))
    exigir(casillas.includes('Único dueño') && casillas.includes('Recién pintado'), `dos etiquetas separadas y marcadas: ${casillas.join(' | ')}`)
    const todas = await p.evaluate(async () => {
      const o = []
      for (const t of document.querySelectorAll('.pestanas:not(.grupos-titulo) .pestana')) { t.click(); await new Promise((r) => setTimeout(r, 60)); o.push(document.querySelector('.descripcion textarea').value) }
      return o
    })
    const pegadas = todas.filter((d) => { const ls = d.split('\n'); const i = ls.findIndex((l) => l.startsWith('🏷️')); return i > 0 && ls[i - 1] !== '' })
    exigir(todas.length >= 12 && !pegadas.length, `en las ${todas.length} descripciones las etiquetas van en su propio bloque (separado por una línea en blanco)`)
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

    for (const [pg, n] of [[p, 'AutoPublicador'], [q, 'catálogo']]) exigir(await pg.evaluate(() => Math.max(document.documentElement.scrollWidth, innerWidth) <= 391), `${n}: sin desborde horizontal en celular`)
    await p.bringToFront(); await p.evaluate(() => document.querySelector('.form-vehiculo').scrollIntoView()); await p.screenshot({ path: path.join(SALIDA, 'sincronia-app.png') })
    exigir(!errores.length, 'sin errores de consola ' + errores.join(' | '))
  } catch (e) { fallos.push(e.message); console.log(e) }
  await b.close(); app.cerrar?.()
  console.log(fallos.length ? 'INCORRECTO ' + fallos.join('; ') : 'CORRECTO'); process.exit(fallos.length ? 1 : 0)
})()
