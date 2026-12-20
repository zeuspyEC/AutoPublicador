// Publicación general (pestaña «General» de AutoPublicador): la feria de carros (por defecto) o de motos con TODOS los
// disponibles del catálogo (títulos, descripción con el listado modelo · motor · año ➜ precio y el contacto de siempre),
// las fotos con precio (1080 × 1350, marco de Tu Primer Carro), las fotos sin marco y la respuesta a un cliente según su
// presupuesto. También el enlace desde el catálogo y el aviso de vehículos sin foto antes del PDF (CAT-02). Catálogo de
// prueba en este teléfono (placas inventadas, sin consultar fuentes).   node pruebas/e2e/feria.cjs [--url ...]
const fs = require('fs')
const path = require('path')
const { abrirApp, navegador, fotosDistintas, SALIDA, comprobar } = require('./comun.cjs')

const unidad = (placa, precio, manual, extra = {}) => ({ placa, precio, agregado: '2026-12-20T10:00:00.000Z', version: '', kilometraje: '', color: '', transmision: '', combustible: '',
  destacados: '', deudas: 'aparte', negociable: true, estado: 'disponible', manual, ...extra })
const UNIDADES = [
  unidad('TST0001', 28500, { marca: 'Toyota', modelo: 'Hilux', anio: '2014', cilindraje: '2.5', carroceria: 'Camioneta' }, { kilometraje: '210000', transmision: 'Manual' }),
  unidad('TST0002', 11500, { marca: 'Kia', modelo: 'Rio', anio: '2016', cilindraje: '1.4', carroceria: 'Sedán' }, { precioAnterior: 12500 }),
  unidad('TS003A', 2300, { marca: 'Yamaha', modelo: 'FZ', anio: '2020', cilindraje: '150', carroceria: 'Moto' }),
  unidad('TST0004', 9000, { marca: 'Chevrolet', modelo: 'Sail', anio: '2018', cilindraje: '1.4' }, { estado: 'reservado' }),
  unidad('TST0005', 7000, { marca: 'Suzuki', modelo: 'Forsa', anio: '1990', cilindraje: '1.0' }, { estado: 'vendido' }),
]
const jpeg = (f) => { const b = fs.readFileSync(f); return b[0] === 0xff && b[1] === 0xd8 && b.length > 20000 }

;(async () => {
  const app = await abrirApp()
  const raiz = app.url.replace(/\/?$/, '/')
  const { b, p, errores } = await navegador(raiz + 'catalogo/')
  p.on('dialog', (d) => d.accept())
  const { exigir, fallar, terminar } = comprobar('feria', 17)
  await b.defaultBrowserContext().overridePermissions(new URL(app.url).origin, ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write'])
  const esperar = (f, arg, ms = 20000) => p.waitForFunction(f, { timeout: ms, polling: 200 }, arg).then(() => true, () => false)
  const pulsar = (sel, inicio) => p.evaluate((s, t) => [...document.querySelectorAll(s)].find((x) => x.textContent.trim().startsWith(t)).click(), sel, inicio)
  const descargas = fs.mkdtempSync(path.join(SALIDA, 'feria-'))
  const bajadas = (re) => fs.readdirSync(descargas).filter((f) => re.test(f)).sort()
  try {
    // ---------- catálogo: solo en este teléfono, con los 5 elegidos ----------
    await p.evaluate((u) => {
      localStorage.removeItem('ap.servidor')
      localStorage.removeItem('ap.general.clase')
      localStorage.setItem('ap.catalogo', JSON.stringify(u))
      localStorage.setItem('ap.catalogo.seleccion', JSON.stringify(u.map((x) => x.placa)))
      localStorage.setItem('ap.perfil', JSON.stringify({ nombre: 'Vendedor de Prueba', telefono: '0987654321', estiloTelefono: 'puntos', horario: 'Todos los días de 08:30 a 17:30' }))
    }, UNIDADES)
    await p.reload({ waitUntil: 'networkidle0' })
    await esperar(() => document.querySelector('.tipo-vehiculo'))
    await pulsar('.tipo-vehiculo button', 'Todos')
    exigir(await esperar(() => document.querySelector('.feria .ayuda')?.textContent.startsWith('3 disponibles.') && document.querySelector('.feria a')?.getAttribute('href') === '../?vista=general'),
      'el catálogo enlaza a la publicación general (3 disponibles, sin el reservado ni el vendido)')
    const sinFotoAntes = await p.$eval('.sin-foto-pdf', (x) => x.textContent).catch(() => '')

    // Una foto a cada disponible
    for (const placa of ['TST0001', 'TST0002', 'TS003A']) {
      await p.evaluate((pl) => [...document.querySelectorAll('.item-resumen')].find((x) => x.textContent.includes(pl)).click(), placa)
      const input = await p.waitForSelector('.item-inventario.abierta .gestor-fotos input[type=file]')
      await input.uploadFile(...(await fotosDistintas(p, 1)))
      await esperar(() => document.querySelectorAll('.item-inventario.abierta .miniaturas li').length === 1, undefined, 30000)
      await p.evaluate((pl) => [...document.querySelectorAll('.item-resumen')].find((x) => x.textContent.includes(pl)).click(), placa)
    }
    const sinFotoDespues = await p.$eval('.sin-foto-pdf', (x) => x.textContent).catch(() => '')
    console.log(`    antes: ${sinFotoAntes}\n    después: ${sinFotoDespues}`)
    // El vendido no va al PDF: antes son 4 sin foto (con el reservado); después solo el reservado
    exigir(sinFotoAntes.startsWith('4 vehículos no tienen foto') && sinFotoDespues.startsWith('1 vehículo no tiene foto y sale sin ella en el PDF: Chevrolet Sail') && !/Kia|Hilux|Yamaha|Forsa/.test(sinFotoDespues),
      'antes del PDF avisa cuáles no tienen foto, por nombre (CAT-02)')

    // ---------- pestaña General de AutoPublicador (por el enlace del catálogo) ----------
    await p.goto(raiz + '?vista=general', { waitUntil: 'networkidle0' })
    await esperar(() => document.querySelector('.feria .texto-feria'))
    const clases = await p.$$eval('.clase-feria .pestana', (x) => x.map((e) => `${e.textContent}${e.getAttribute('aria-checked') === 'true' ? '*' : ''}`))
    exigir(clases.join('|') === 'Carros (2)*|Motos (1)' && (await p.$eval('.barra nav button.activa', (x) => x.textContent)) === 'General', `abre en la pestaña General con «Carros» elegido: ${clases.join(' ')}`)

    const titulos = await p.$$eval('.feria .lista-titulos .texto-titulo', (x) => x.map((e) => e.textContent))
    console.log('    ' + titulos.join('\n    '))
    exigir(titulos[0] === '🚗 FERIA DE VEHÍCULOS AL NORTE DE QUITO 🔥 DESDE $11.500 · TODOS NEGOCIABLES 📲 0987.654.321', 'el primer título: feria, zona, desde el más barato de los carros, negociables y el número')
    exigir(titulos.length >= 8 && titulos.every((t) => t.includes('$11.500') && /0987\.654\.321$/.test(t) && [...t].length <= 100 && !/MOTOS|🏍️/.test(t)), `los ${titulos.length} títulos llevan el «desde», el número al final, caben en 100 caracteres y no ofrecen motos`)

    const desc = await p.$eval('.feria .texto-feria', (x) => x.textContent)
    console.log('    ' + desc.split('\n').join('\n    '))
    exigir(desc.includes('ESTOS SON ALGUNOS DE LOS VEHÍCULOS QUE DISPONEMOS AHORA MISMO:\n🚗 Kia Rio 1.4L 2016 ➜ $11.500 (antes $12.500)\n🛻 Toyota Hilux 2.5L 2014 ➜ $28.500\n'),
      'el listado: modelo, motor y año con el precio a la derecha, de menor a mayor, solo carros y camionetas')
    exigir(!/Sail|Forsa|Yamaha|TST000|TS003A/.test(desc), 'ni el reservado, ni el vendido, ni la moto, ni ninguna placa')
    exigir(desc.includes('Escríbeme directo al WhatsApp y te lo envío: 0987.654.321') && desc.includes('📍 UBICACIÓN: Sector El Inca (Norte de Quito)') && desc.includes('👨‍💼 ASESOR: VENDEDOR DE PRUEBA') && desc.includes('⏰ HORARIO: Todos los días de 08:30 a 17:30'),
      'pide que escriban por el catálogo completo y cierra con el contacto de siempre (sector, horario, asesor)')

    // Copiar con negritas (portapapeles real)
    await p.evaluate(() => navigator.clipboard.writeText('(vacío)'))
    await pulsar('.feria button', 'Copiar descripción')
    await new Promise((r) => setTimeout(r, 400))
    const pegado = (await p.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n')
    const normal = await p.evaluate((s) => s.replace(/[\u{1D400}-\u{1D7FF}]/gu, (x) => x.normalize('NFKC')), pegado)
    exigir(/[\u{1D5D4}-\u{1D7FF}]/u.test(pegado) && normal === desc && pegado.includes('0987.654.321'), 'se copia con negritas, el teléfono intacto y, sin ellas, idéntica a la vista')

    // Feria de motos: la otra clase, recordada al volver
    await pulsar('.clase-feria .pestana', 'Motos')
    await esperar(() => document.querySelector('.feria .lista-titulos .texto-titulo')?.textContent.startsWith('🏍️'))
    const tm = await p.$$eval('.feria .lista-titulos .texto-titulo', (x) => x.map((e) => e.textContent).join('\n'))
    const dm = await p.$eval('.feria .texto-feria', (x) => x.textContent)
    exigir(tm.startsWith('🏍️ FERIA DE MOTOS AL NORTE DE QUITO 🔥 DESDE $2.300') && tm.includes('¡LLÉVATE HOY MISMO TU MOTO!') && !/VEHÍCULO|CARRO|🚗/.test(tm)
      && dm.includes('ESTOS SON ALGUNAS DE LAS MOTOS QUE DISPONEMOS AHORA MISMO:\n🏍️ Yamaha FZ 150 cc 2020 ➜ $2.300') && !/Kia|Hilux|vehículo/i.test(dm), 'la feria de motos: solo la moto, con sus títulos y en femenino')
    await p.reload({ waitUntil: 'networkidle0' })
    await esperar(() => document.querySelector('.feria .texto-feria'))
    exigir((await p.$eval('.clase-feria .pestana[aria-checked=true]', (x) => x.textContent)) === 'Motos (1)', 'la elección (Motos) se recuerda al volver')
    await pulsar('.clase-feria .pestana', 'Carros')

    // Fotos con precio: sin menú de compartir (computadora) se descargan; en el celular se comparten juntas (no se prueba aquí)
    const cdp = await p.createCDPSession()
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: descargas })
    await p.evaluate(() => { navigator.canShare = () => false })
    await esperar(() => [...document.querySelectorAll('.feria button')].some((x) => x.textContent === 'Fotos con precio (2)'))
    await pulsar('.feria button', 'Fotos con precio')
    await esperar(() => /Listo: 2 fotos con precio/.test(document.querySelector('.feria .aviso')?.textContent ?? ''), undefined, 60000)
    const medidas = await p.$$eval('.fotos-precio img', (x) => Promise.all(x.map((i) => i.decode().then(() => `${i.naturalWidth}x${i.naturalHeight}`))))
    exigir(medidas.join() === '1080x1350,1080x1350', `las 2 fotos con precio quedan a la vista en 1080 × 1350: ${medidas.join(', ')}`)
    await esperar(() => false, undefined, 2000)
    const conPrecio = bajadas(/^precio-.*\.jpg$/)
    exigir(conPrecio.length === 2 && /^precio-01-Kia/.test(conPrecio[0]) && /^precio-02-Toyota/.test(conPrecio[1]) && conPrecio.every((f) => jpeg(path.join(descargas, f))), `fotos con precio descargadas (JPEG), en el orden de la lista: ${conPrecio.join(', ')}`)
    await pulsar('.feria button', 'Fotos sin marco')
    await esperar(() => /Listo: 2 fotos descargadas/.test(document.querySelector('.feria .aviso')?.textContent ?? ''), undefined, 30000)
    await esperar(() => false, undefined, 2000)
    const sinMarco = bajadas(/^feria-/)
    exigir(sinMarco.length === 2 && /^feria-01-Kia/.test(sinMarco[0]) && /^feria-02-Toyota/.test(sinMarco[1]) && sinMarco.every((f) => fs.statSync(path.join(descargas, f)).size > 10000), `fotos sin marco: ${sinMarco.join(', ')}`)

    // Responder a un cliente según su presupuesto (busca en carros y motos)
    const escribir = async (etiqueta, texto) => { const h = await p.evaluateHandle((t) => [...document.querySelectorAll('.campos-cliente label')].find((x) => x.textContent.startsWith(t)).querySelector('input'), etiqueta); await h.asElement().type(texto) }
    await escribir('Presupuesto', '12000')
    await escribir('Nombre', 'maría josé')
    await escribir('Su WhatsApp', '0991234567')
    await esperar(() => document.querySelector('.responder-cliente .texto-feria')?.textContent.includes('$12.000'))
    const msg = await p.$eval('.responder-cliente .texto-feria', (x) => x.textContent)
    console.log('    ' + msg.split('\n').join('\n    '))
    exigir(msg.startsWith('¡Hola María! 👋') && msg.includes('Con un presupuesto de *$12.000* tengo estas opciones para ti:\n🚗 Kia Rio 1.4L 2016 ➜ $11.500 (antes $12.500)\n🏍️ Yamaha FZ 150 cc 2020 ➜ $2.300') && !/Hilux|Sail|Forsa/.test(msg) && /📲 0987\.654\.321$/.test(msg),
      'la respuesta lista lo que le alcanza, del más cercano al presupuesto hacia abajo, y cierra con el contacto')
    const enlace = await p.$eval('.responder-cliente a.boton', (x) => [x.textContent, x.href])
    exigir(enlace[0] === 'Abrir su chat de WhatsApp' && enlace[1].startsWith('https://wa.me/593991234567?text=') && decodeURIComponent(enlace[1].split('text=')[1]) === msg, 'abre el chat del cliente con el mensaje listo')

    await p.$eval('.feria', (x) => x.scrollIntoView()); await p.screenshot({ path: path.join(SALIDA, 'feria.png'), fullPage: true })
    exigir(await p.evaluate(() => Math.max(document.documentElement.scrollWidth, innerWidth) <= 391 && [...document.querySelectorAll('.barra nav button')].every((x) => x.getBoundingClientRect().right <= innerWidth)) && !errores.length,
      `sin desplazamiento horizontal, las 5 pestañas a la vista y sin errores${errores.length ? ': ' + errores.join(' | ') : ''}`)
  } catch (e) { fallar(e) }
  await b.close(); await app.cerrar()
  fs.rmSync(descargas, { recursive: true, force: true })
  terminar()
})()
