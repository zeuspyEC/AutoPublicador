// Página «Catálogo para clientes» de punta a punta, con consultas REALES al servidor publicado (SRI + ATM):
// placas con precio → datos oficiales → filtros por precio → edición (km, puntos a favor, deudas incluidas, foto) →
// vista previa A4 → PDF descargado y válido (hojas, enlaces) → texto para WhatsApp → se conserva al recargar.
//   node pruebas/e2e/catalogo.cjs [--url https://zeuspyec.github.io/AutoPublicador/]
const fs = require('fs')
const path = require('path')
const { abrirApp, navegador, medirContraste, placa, SALIDA, comprobar } = require('./comun.cjs')

const AUTO = placa('MCW0516') // en vivo: un Chevrolet Corsa 2002 real (referencias/privado/placas.json)
const LISTA = `${AUTO} -> 3.990\n${placa('PJT512').replace(/^([A-Z]+)(\d)/, '$1-$2')}: $2,800\n${placa('JQ051K')} 1.250\nGSD5678 -> 6.500\nesto no es una placa`

;(async () => {
  const app = await abrirApp()
  const pagina = app.url.replace(/\/?$/, '/') + 'catalogo/'
  const { b, p, errores } = await navegador(pagina)
  const { exigir, fallar, terminar } = comprobar('catalogo', 46)
  const texto = (s) => p.$eval(s, (e) => e.textContent)
  const boton = (t) => p.evaluate((t) => { const x = [...document.querySelectorAll('button, a')].find((e) => e.textContent.trim().startsWith(t)); x?.click(); return !!x }, t)
  const sinDesborde = () => p.evaluate(() => Math.max(document.documentElement.scrollWidth, innerWidth) <= 391)
  const foto = (n) => p.screenshot({ path: path.join(SALIDA, `catalogo-${n}.png`), fullPage: true })
  const hojas = () => p.$$eval('.hoja', (x) => x.length)
  // Sección de vehículos (Todos · Carros · Motos): el catálogo abre en «Carros» (CAT-08)
  const seccion = (n) => p.evaluate((n) => { const x = [...document.querySelectorAll('.pestana[role="radio"]')].find((e) => e.textContent.trim().startsWith(n)); x?.click(); return !!x }, n)

  try {
    await p.reload({ waitUntil: 'networkidle0' })
    exigir((await p.title()) === 'Catálogo para clientes', 'título de la página')
    exigir((await p.$eval('#negocio', (e) => e.value)) === 'Tu Primer Carro', 'negocio predeterminado: Tu Primer Carro')
    exigir((await p.$eval('#telefono-negocio', (e) => e.value)) === '0987654321', 'toma el número del perfil del vendedor')

    // 1) Lista con formatos distintos y una línea inválida
    await p.type('#lista-placas', LISTA)
    exigir((await texto('#t-agregar ~ .aviso')).includes('esto no es una placa'), 'avisa la línea que no entiende')
    exigir(await boton('Agregar 4 vehículos'), 'reconoce 4 placas con precio («->», «:», «$2,800», espacio)')
    await p.waitForFunction(() => /vehículos? agregados? con|de \d+ placas consultadas/.test(document.body.textContent), { timeout: 240000 })
    const enCarros = await p.evaluate(() => ({ activa: document.querySelector('.pestana.activa[role="radio"]')?.textContent.trim() ?? '', precios: [...document.querySelectorAll('.item-precio')].map((e) => e.textContent) }))
    exigir(enCarros.activa.startsWith('Carros') && JSON.stringify(enCarros.precios) === JSON.stringify(['$2.800', '$3.990', '$6.500']), `abre en «Carros»: la moto no sale hasta elegir «Todos» (${enCarros.activa} · ${enCarros.precios.join(', ')})`)
    await seccion('Todos')
    await p.waitForFunction(() => document.querySelectorAll('.item-precio').length === 4, { timeout: 5000 }).catch(() => {})
    const precios = await p.$$eval('.item-precio', (x) => x.map((e) => e.textContent))
    exigir(JSON.stringify(precios) === JSON.stringify(['$1.250', '$2.800', '$3.990', '$6.500']), `precios leídos y ordenados de menor a mayor (${precios.join(', ')})`)
    const nombres = await p.$$eval('.item-nombre', (x) => x.map((e) => e.textContent))
    exigir(nombres.some((n) => n.includes('Chevrolet Corsa 5P A/C 1.4L 2002')), `datos oficiales del SRI (${nombres.join(' · ')})`)
    exigir((await hojas()) === 5, 'vista previa: portada + 4 fichas')
    exigir(await sinDesborde(), 'página sin desbordamiento a 390 px')

    // 2) Filtro por rango de precio
    const [, desde, hasta] = await p.$$('.filtros input')
    await desde.type('2500'); await hasta.type('4000')
    exigir((await p.$$('.item-inventario')).length === 2, 'filtro $2.500–$4.000 deja 2 vehículos')
    exigir((await hojas()) === 3, 'el PDF solo lleva los que cumplen el filtro (portada + 2)')
    await desde.click({ clickCount: 3 }); await desde.press('Backspace')
    await hasta.click({ clickCount: 3 }); await hasta.press('Backspace')

    // 3) Editar un vehículo: km, puntos a favor, deudas incluidas, foto
    await p.evaluate((a) => [...document.querySelectorAll('.item-resumen')].find((x) => x.textContent.includes(a)).click(), AUTO)
    const editor = await p.$('.editor-unidad')
    const campos = await editor.$$('input.entrada') // [0] = precio
    await (await editor.$$('label.campo')).reduce(async (hecho, l) => (await hecho) || ((await l.evaluate((x) => x.textContent.startsWith('Kilometraje'))) && (await (await l.$('input')).type('185000'), true)), Promise.resolve(false))
    await (await editor.$('textarea')).type('Llantas nuevas\nRecién afinado')
    await p.evaluate(() => [...document.querySelectorAll('.editor-unidad label')].find((l) => l.textContent.includes('ya los incluye')).querySelector('input').click())
    const subir = await editor.$('.gestor-fotos input[type=file]')
    await subir.uploadFile(...[1, 2, 3, 4].map((i) => path.resolve(__dirname, `fotos/prueba-${i}.jpg`)))
    await p.waitForFunction(() => document.querySelectorAll('.miniaturas li').length === 4, { timeout: 20000 })
    exigir((await texto('.miniaturas li.principal')).includes('Principal'), '4 fotos a la vez: la primera es la principal')
    // Por su CONTENIDO (SHA-256): mientras se sube, la foto pasa de ser un archivo del teléfono a tener el identificador del
    // servidor, y comparar por identificador daba por distinta a la misma foto según el momento del toque
    const huellaDe = (selector) => p.evaluate(async (sel, placa) => {
      const src = document.querySelector(sel)?.src ?? ''
      const id = /\/fotos\/[A-Z0-9]+\/([0-9a-f]{32})/.exec(src)?.[1]
      const c = JSON.parse(localStorage.getItem('ap.servidor'))
      if (id) return (await (await fetch(`${c.url}/fotos/${placa}`, { headers: { 'X-Clave': c.clave } })).json()).find((f) => f.id === id)?.sha256 ?? ''
      if (!src) return ''
      return [...new Uint8Array(await crypto.subtle.digest('SHA-256', await (await fetch(src)).arrayBuffer()))].map((x) => x.toString(16).padStart(2, '0')).join('')
    }, selector, AUTO).catch(() => '')
    const tercera = await huellaDe('.miniaturas li:nth-child(3) img')
    exigir(/^[0-9a-f]{64}$/.test(tercera), 'se identifica la tercera foto por su contenido')
    await p.evaluate(() => document.querySelectorAll('.miniaturas li')[2].querySelector('button[aria-label="Hacer principal"]').click())
    let principal = ''
    for (const fin = Date.now() + 5000; principal !== tercera && Date.now() < fin;) { principal = await huellaDe('.miniaturas li.principal img'); if (principal !== tercera) await new Promise((r) => setTimeout(r, 100)) }
    exigir(principal === tercera, '«Hacer principal» cambia la foto de la ficha')
    await p.waitForFunction(() => document.querySelector('.h-foto:not(.sin-foto) img') && document.querySelector('.h-galeria'), { timeout: 15000 })
    exigir((await p.$$('.h-galeria .h-fotos figure')).length === 3, 'hoja de fotos con las otras 3 (detrás de su ficha)')
    exigir((await p.evaluate((a) => [...document.querySelectorAll('.h-ficha')].find((h) => h.textContent.includes(a)).textContent, AUTO)).includes('+3 fotos en la hoja siguiente'), 'la ficha avisa que hay más fotos')
    exigir((await hojas()) === 6, 'vista previa: portada + 4 fichas + 1 hoja de fotos')
    // Otra pestaña del mismo teléfono ve los cambios al instante (sin recargar)
    const p2 = await b.newPage()
    await p2.setViewport({ width: 390, height: 844, isMobile: true })
    await p2.goto(pagina, { waitUntil: 'networkidle0' })
    await p2.waitForSelector('.item-inventario')
    await p.bringToFront() // las pestañas de fondo no procesan clics de puppeteer
    await campos[0].click({ clickCount: 3 }); await campos[0].type('3995')
    await p2.waitForFunction(() => [...document.querySelectorAll('.item-precio')].some((e) => e.textContent === '$3.995'), { timeout: 8000, polling: 250 }) // pestaña de fondo: sin requestAnimationFrame
      .then(() => exigir(true, 'otra pestaña ve el precio nuevo al instante'), () => exigir(false, 'otra pestaña ve el precio nuevo al instante'))
    await p2.close()
    await campos[0].click({ clickCount: 3 }); await campos[0].type('3990')
    await new Promise((r) => setTimeout(r, 700))
    const ficha = await p.evaluate((a) => [...document.querySelectorAll('.h-ficha')].find((h) => h.textContent.includes(a)).textContent, AUTO)
    exigir(ficha.includes('185.000 km'), 'la ficha muestra el kilometraje escrito')
    exigir(ficha.includes('Llantas nuevas') && ficha.includes('Recién afinado'), 'los puntos a favor salen en «Resumen del precio»')
    exigir(ficha.includes('Incluye los valores pendientes del SRI') && ficha.includes('Incluidos'), 'deudas incluidas en el precio')
    exigir(/Precio de venta\$3\.990,00.*Total con todo al día\$3\.990,00/.test(ficha), 'con deudas incluidas el total es el precio')
    exigir(/Verificado en el SRI(, la ATM y la AMT| y la ATM)/.test(ficha), 'sello de verificación con las fuentes que respondieron (SRI y ATM; también la AMT si la consulta llegó desde Ecuador)')
    await foto('editor')

    // 4) Cliente y marca en la portada
    await p.evaluate(() => [...document.querySelectorAll('.para-quien label')].find((l) => l.textContent.includes('Para un cliente')).querySelector('input').click())
    await (await p.waitForSelector('.exportar input[placeholder^="Ej.: Juan"]')).type('Juan Pérez')
    const portada = await texto('.h-portada')
    exigir(portada.includes('Juan Pérez'), 'portada con el nombre del cliente')
    exigir(portada.includes('098 765 4321') && !portada.includes('Vendedor de Prueba'), 'portada con el número y SIN el nombre del vendedor')
    exigir(await p.$eval('.h-portada .h-logo-portada', (i) => i.complete && i.naturalWidth > 0), 'logo del negocio en la portada')
    exigir((await p.$$('.hoja .h-agua')).length === (await hojas()), 'marca de agua en todas las hojas')
    // Nada puede quedar debajo del pie (ni salirse de la hoja): se mide contra el borde superior del pie
    for (const ancho of [360, 412, 768, 1280]) {
      await p.setViewport({ width: ancho, height: 900, deviceScaleFactor: 2, isMobile: true, hasTouch: true }) // cambiar isMobile recargaría la página
      const ok = await p.evaluate((a) => Math.max(document.documentElement.scrollWidth, innerWidth) <= a + 1, ancho)
      exigir(ok, `sin desbordamiento a ${ancho} px`)
    }
    await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
    const desbordes = await p.$$eval('.hoja', (x) => x.flatMap((h, i) => {
      const limite = (h.querySelector('.h-pie, .h-llamada') ?? h).getBoundingClientRect().top
      return [...h.querySelectorAll('.h-cuerpo > *, .h-portada > :not(.h-agua):not(.h-llamada)')].filter((e) => e.getBoundingClientRect().bottom > limite + 1).map(() => i + 1)
    }))
    exigir(!desbordes.length, `nada se sale de las hojas${desbordes.length ? ` (hojas ${desbordes.join(', ')})` : ''}`)
    const malos = await p.evaluate(medirContraste)
    exigir(!malos.length, `contraste suficiente${malos.length ? ':\n      ' + malos.slice(0, 8).join('\n      ') : ''}`)
    exigir(await sinDesborde(), 'vista previa reducida sin desbordar el celular')
    await foto('vista-previa')

    // 5) PDF real
    const cdp = await p.createCDPSession()
    const carpeta = fs.mkdtempSync(path.join(SALIDA, 'pdf-'))
    await cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: carpeta })
    await p.setViewport({ width: 1000, height: 900, deviceScaleFactor: 1 }) // en el celular «Compartir»; aquí se descarga
    await p.waitForFunction(() => [...document.querySelectorAll('button')].some((b) => b.textContent === 'Descargar PDF' && !b.disabled), { timeout: 30000 }) // al cambiar de modo el navegador recarga
    await seccion('Todos') // la recarga vuelve a «Carros» (CAT-08): el PDF de esta prueba lleva también la moto
    await p.waitForFunction(() => document.querySelectorAll('.hoja').length === 6, { timeout: 10000 }).catch(() => {})
    exigir(await boton('Descargar PDF'), 'botón «Descargar PDF»')
    await p.waitForFunction(() => /PDF descargado|No se pudo/.test(document.body.textContent), { timeout: 180000 })
    for (let i = 0; i < 20 && !fs.readdirSync(carpeta).some((f) => f.endsWith('.pdf')); i++) await new Promise((r) => setTimeout(r, 250))
    const archivo = fs.readdirSync(carpeta).find((f) => f.endsWith('.pdf'))
    const pdf = archivo ? fs.readFileSync(path.join(carpeta, archivo)) : Buffer.alloc(0)
    const txt = pdf.toString('latin1')
    exigir(txt.startsWith('%PDF-'), `PDF válido (${archivo}, ${(pdf.length / 1048576).toFixed(1)} MB)`)
    exigir((txt.match(/\/Type \/Page\b/g) ?? []).length === 6, 'el PDF tiene las 6 hojas de la vista previa')
    exigir(txt.includes('wa.me/593987654321') && txt.includes('srienlinea.sri.gob.ec'), 'enlaces tocables a WhatsApp y al SRI dentro del PDF')
    // La franja azul de abajo, ENTERA, abre WhatsApp: en cada hoja un solo enlace la cubre de lado a lado y ningún otro la pisa
    const franjas = await p.$$eval('.hoja', (hs) => hs.map((h) => {
      const c = h.getBoundingClientRect(), r = h.querySelector('.h-pie, .h-llamada').getBoundingClientRect()
      return { x1: (r.left - c.left) / c.width, x2: (r.right - c.left) / c.width, y1: (c.bottom - r.bottom) / c.height, y2: (c.bottom - r.top) / c.height } // desde abajo, como el PDF
    }))
    const enlacesDe = txt.split(/\/Type \/Page\b/).slice(1).map((t) => [...t.matchAll(/\/Rect \[([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+)[^\]]*\][^]*?\/URI \(((?:\\.|[^)\\])*)\)/g)].map((m) => {
      const [x1, y1, x2, y2] = m.slice(1, 5).map(Number)
      return { x1: Math.min(x1, x2) / 595.28, x2: Math.max(x1, x2) / 595.28, y1: Math.min(y1, y2) / 841.89, y2: Math.max(y1, y2) / 841.89, url: decodeURIComponent(m[5].replace(/\\(.)/g, '$1')) }
    }))
    const T = 0.001 // 0,2 mm de ancho y 0,3 mm de alto
    const malas = franjas.map((f, i) => {
      const tocan = enlacesDe[i].filter((e) => e.x1 < f.x2 - T && e.x2 > f.x1 + T && e.y1 < f.y2 - T && e.y2 > f.y1 + T)
      const entera = f.x1 < T && f.x2 > 1 - T && f.y1 < T // la franja llega a los tres bordes de la hoja
      const cubre = tocan.length === 1 && tocan[0].x1 < f.x1 + T && tocan[0].x2 > f.x2 - T && tocan[0].y1 < f.y1 + T && tocan[0].y2 > f.y2 - T
      return entera && cubre && /^https:\/\/wa\.me\/593987654321(\?text=Hola.+)?$/.test(tocan[0].url) ? '' : `hoja ${i + 1}: ${JSON.stringify({ f, tocan })}`
    }).filter(Boolean)
    exigir(enlacesDe.length === 6 && !malas.length, `toda la franja azul de cada hoja abre WhatsApp, con un solo enlace${malas.length ? ':\n      ' + malas.join('\n      ') : ''}`)
    exigir(/^https:\/\/wa\.me\/593987654321\?text=Hola.*Vi el catálogo que me enviaste/.test(enlacesDe[0].at(-1)?.url ?? ''), 'la portada conserva su mensaje')
    exigir(enlacesDe.some((l) => l.some((e) => e.url.includes('(placa '))), 'las fichas conservan el mensaje con su vehículo')
    fs.rmSync(carpeta, { recursive: true, force: true })
    for (const [i, h] of (await p.$$('.hoja')).entries()) await h.screenshot({ path: path.join(SALIDA, `catalogo-hoja-${i + 1}.png`) })

    // 6) Texto para WhatsApp y persistencia
    const wa = await p.$eval('.acciones-catalogo a[href^="https://wa.me/"]', (a) => decodeURIComponent(a.href))
    exigir(wa.includes('*TU PRIMER CARRO*') && wa.includes('*$3.990*') && wa.includes('098 765 4321'), 'lista para WhatsApp con precios y número')
    await p.reload({ waitUntil: 'networkidle0' })
    await seccion('Todos') // al recargar vuelve a «Carros»: la moto también debe conservarse
    await p.waitForFunction(() => document.querySelectorAll('.item-inventario').length === 4, { timeout: 5000 }).catch(() => {})
    exigir((await p.$$('.item-inventario')).length === 4, 'los vehículos se conservan al recargar')
    await p.waitForFunction(() => document.querySelector('.h-foto:not(.sin-foto) img') && document.querySelectorAll('.h-galeria figure').length === 3, { timeout: 15000 })
      .then(() => exigir(true, 'las 4 fotos se conservan al recargar (IndexedDB)'), () => exigir(false, 'las 4 fotos se conservan al recargar (IndexedDB)'))
    exigir(!errores.length, `sin errores de JavaScript${errores.length ? ': ' + errores.join(' | ') : ''}`)
  } catch (e) {
    fallar(e)
    await foto('error').catch(() => {})
  } finally {
    await b.close()
    app.cerrar()
  }
  terminar()
})()
