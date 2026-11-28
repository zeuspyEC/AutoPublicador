// Página «Catálogo para clientes» de punta a punta, con consultas REALES al servidor publicado (SRI + ATM):
// placas con precio → datos oficiales → filtros por precio → edición (km, puntos a favor, deudas incluidas, foto) →
// vista previa A4 → PDF descargado y válido (hojas, enlaces) → texto para WhatsApp → se conserva al recargar.
//   node pruebas/e2e/catalogo.cjs [--url https://zeuspyec.github.io/AutoPublicador/]
const fs = require('fs')
const path = require('path')
const { abrirApp, navegador, medirContraste, SALIDA } = require('./comun.cjs')

const LISTA = 'MCW0516 -> 3.990\nPJT-512: $2,800\nJQ051K 1.250\nGSD5678 -> 6.500\nesto no es una placa'

;(async () => {
  const app = await abrirApp()
  const pagina = app.url.replace(/\/?$/, '/') + 'catalogo/'
  const { b, p, errores } = await navegador(pagina)
  const fallos = []
  const exigir = (c, m) => { console.log(c ? 'ok   ' : 'FALLA', m); if (!c) fallos.push(m) }
  const texto = (s) => p.$eval(s, (e) => e.textContent).catch(() => '')
  const boton = (t) => p.evaluate((t) => { const x = [...document.querySelectorAll('button, a')].find((e) => e.textContent.trim().startsWith(t)); x?.click(); return !!x }, t)
  const sinDesborde = () => p.evaluate(() => Math.max(document.documentElement.scrollWidth, innerWidth) <= 391)
  const foto = (n) => p.screenshot({ path: path.join(SALIDA, `catalogo-${n}.png`), fullPage: true })
  const hojas = () => p.$$eval('.hoja', (x) => x.length)

  try {
    await p.reload({ waitUntil: 'networkidle0' })
    exigir((await p.title()) === 'Catálogo para clientes', 'título de la página')
    exigir((await p.$eval('.campos-negocio input', (e) => e.value)) === 'Tu Primer Carro', 'negocio predeterminado: Tu Primer Carro')
    exigir((await p.$$eval('.campos-negocio input', (x) => x[1].value)) === '0987654321', 'toma el número del perfil del vendedor')

    // 1) Lista con formatos distintos y una línea inválida
    await p.type('#lista-placas', LISTA)
    exigir((await texto('#t-agregar ~ .aviso')).includes('esto no es una placa'), 'avisa la línea que no entiende')
    exigir(await boton('Agregar 4 vehículos'), 'reconoce 4 placas con precio («->», «:», «$2,800», espacio)')
    await p.waitForFunction(() => /agregados|consultadas/.test(document.body.textContent), { timeout: 240000 })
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
    await p.evaluate(() => [...document.querySelectorAll('.item-resumen')].find((x) => x.textContent.includes('MCW0516')).click())
    const editor = await p.$('.editor-unidad')
    const campos = await editor.$$('input.entrada')
    await campos[1].type('185000')
    await (await editor.$('textarea')).type('Llantas nuevas\nRecién afinado')
    await p.evaluate(() => [...document.querySelectorAll('.editor-unidad label')].find((l) => l.textContent.includes('ya los incluye')).querySelector('input').click())
    const subir = await editor.$('input[type=file]')
    await subir.uploadFile(path.resolve(__dirname, '../../public/icono-512.png'))
    await p.waitForFunction(() => document.querySelector('.h-foto:not(.sin-foto) img'), { timeout: 15000 })
    const ficha = await p.evaluate(() => [...document.querySelectorAll('.h-ficha')].find((h) => h.textContent.includes('MCW0516')).textContent)
    exigir(ficha.includes('185.000 km'), 'la ficha muestra el kilometraje escrito')
    exigir(ficha.includes('Llantas nuevas') && ficha.includes('Recién afinado'), 'los puntos a favor salen en «Resumen del precio»')
    exigir(ficha.includes('Incluye los valores pendientes del SRI') && ficha.includes('Incluidos'), 'deudas incluidas en el precio')
    exigir(/Precio de venta\$3\.990,00.*Total con todo al día\$3\.990,00/.test(ficha), 'con deudas incluidas el total es el precio')
    exigir(ficha.includes('Verificado en el SRI y la ATM'), 'sello de verificación SRI + ATM')
    await foto('editor')

    // 4) Cliente y marca en la portada
    await p.type('.exportar .campo input', 'Juan Pérez')
    const portada = await texto('.h-portada')
    exigir(portada.includes('Juan Pérez'), 'portada con el nombre del cliente')
    exigir(portada.includes('098 765 4321') && !portada.includes('Vendedor de Prueba'), 'portada con el número y SIN el nombre del vendedor')
    exigir(await p.$eval('.h-portada .h-logo-portada', (i) => i.complete && i.naturalWidth > 0), 'logo del negocio en la portada')
    exigir((await p.$$('.hoja .h-agua')).length === (await hojas()), 'marca de agua en todas las hojas')
    // Nada puede quedar debajo del pie (ni salirse de la hoja): se mide contra el borde superior del pie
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
    exigir(await boton('Descargar PDF'), 'botón «Descargar PDF»')
    await p.waitForFunction(() => /PDF descargado|No se pudo/.test(document.body.textContent), { timeout: 180000 })
    for (let i = 0; i < 20 && !fs.readdirSync(carpeta).some((f) => f.endsWith('.pdf')); i++) await new Promise((r) => setTimeout(r, 250))
    const archivo = fs.readdirSync(carpeta).find((f) => f.endsWith('.pdf'))
    const pdf = archivo ? fs.readFileSync(path.join(carpeta, archivo)) : Buffer.alloc(0)
    const txt = pdf.toString('latin1')
    exigir(txt.startsWith('%PDF-'), `PDF válido (${archivo}, ${(pdf.length / 1048576).toFixed(1)} MB)`)
    exigir((txt.match(/\/Type \/Page\b/g) ?? []).length === 5, 'el PDF tiene las 5 hojas de la vista previa')
    exigir(txt.includes('wa.me/593987654321') && txt.includes('srienlinea.sri.gob.ec'), 'enlaces tocables a WhatsApp y al SRI dentro del PDF')
    fs.rmSync(carpeta, { recursive: true, force: true })
    for (const [i, h] of (await p.$$('.hoja')).entries()) await h.screenshot({ path: path.join(SALIDA, `catalogo-hoja-${i + 1}.png`) })

    // 6) Texto para WhatsApp y persistencia
    const wa = await p.$eval('.acciones-catalogo a[href^="https://wa.me/"]', (a) => decodeURIComponent(a.href))
    exigir(wa.includes('*TU PRIMER CARRO*') && wa.includes('*$3.990*') && wa.includes('098 765 4321'), 'lista para WhatsApp con precios y número')
    await p.reload({ waitUntil: 'networkidle0' })
    exigir((await p.$$('.item-inventario')).length === 4, 'los vehículos se conservan al recargar')
    await p.waitForFunction(() => document.querySelector('.h-foto:not(.sin-foto) img'), { timeout: 15000 }).then(() => exigir(true, 'la foto se conserva (IndexedDB)'), () => exigir(false, 'la foto se conserva (IndexedDB)'))
    exigir(!errores.length, `sin errores de JavaScript${errores.length ? ': ' + errores.join(' | ') : ''}`)
  } catch (e) {
    fallos.push(e.message)
    console.log('FALLA', e.message)
    await foto('error').catch(() => {})
  } finally {
    await b.close()
    app.cerrar()
  }
  console.log(fallos.length ? `\n${fallos.length} FALLA(S)` : '\nCORRECTO')
  process.exit(fallos.length ? 1 : 0)
})()
