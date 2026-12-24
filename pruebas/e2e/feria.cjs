// Publicación general (pestaña «General» de AutoPublicador): la feria de carros (por defecto) o de motos con TODOS los
// disponibles del catálogo (títulos, descripción con el listado modelo · motor · año ➜ precio y el contacto de siempre),
// las fotos con precio (1080 × 1350, marco de Tu Primer Carro: se preparan solas, se guardan y solo se rehacen las que
// cambian) y las fotos sin marco, descargadas una por una. También el enlace desde el catálogo y el aviso de vehículos sin foto antes del PDF (CAT-02). Catálogo de
// prueba en este teléfono (placas inventadas, sin consultar fuentes).   node pruebas/e2e/feria.cjs [--url ...]
const fs = require('fs')
const { execFileSync } = require('child_process')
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
/** Abre el .zip con el lector de Python (zipfile: comprueba el CRC de cada archivo) y dice nombre, tamaño, si es JPEG y sus medidas. */
const abrirZip = (archivo) => {
  const py = path.join(__dirname, '../../servidor-local', process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python')
  const codigo = 'import sys,zipfile,json,io\nfrom PIL import Image\nz=zipfile.ZipFile(sys.argv[1])\nassert z.testzip() is None\nr=[]\nfor i in z.infolist():\n b=z.read(i)\n im=Image.open(io.BytesIO(b))\n r.append({"nombre":i.filename,"bytes":len(b),"jpeg":b[:2]==b"\\xff\\xd8" and im.format=="JPEG","ancho":im.size[0],"alto":im.size[1]})\nprint(json.dumps(r))'
  try { return JSON.parse(execFileSync(py, ['-c', codigo, archivo], { encoding: 'utf8' })) } catch (e) { return [{ error: String(e.message).slice(0, 200) }] }
}

;(async () => {
  const app = await abrirApp()
  const raiz = app.url.replace(/\/?$/, '/')
  const { b, p, errores } = await navegador(raiz + 'catalogo/')
  p.on('dialog', (d) => d.accept())
  const { exigir, fallar, terminar } = comprobar('feria', 21)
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
    // ---------- un reservado se trata como un vendido (v0.52, pedido del dueño): no se ve, no se marca y no se comparte ----------
    const barra = () => p.$eval('.barra-seleccion span', (x) => x.textContent)
    const enLista = () => p.$$eval('.item-inventario', (l) => l.map((x) => { const c = x.querySelector('input[type=checkbox]'); return `${x.querySelector('.chapa').textContent}${c.checked ? '+' : ''}${c.disabled ? '!' : ''}` }).sort().join(' '))
    const paraWhatsApp = () => p.$eval('a[href^="https://wa.me/?text="]', (x) => decodeURIComponent(x.href))
    const verTodos = () => p.evaluate(() => [...document.querySelectorAll('.opciones-filtro label')].find((x) => x.textContent.trim() === 'Mostrar reservados y vendidos').querySelector('input').click())
    const hojas = () => p.$$eval('.vista-hojas .hoja', (l) => l.map((x) => x.textContent).join(' '))
    exigir(await enLista() === 'TS003A+ TST0001+ TST0002+' && await barra() === '3 de 3 en el PDF' && !/Sail|Forsa/.test(await paraWhatsApp() + await hojas()),
      `el reservado y el vendido, aunque estaban elegidos, no salen en la lista, ni en el PDF, ni en el texto para WhatsApp (${await enLista()})`)
    await verTodos()
    await pulsar('.barra-seleccion button', 'Todos')
    exigir(await enLista() === 'TS003A+ TST0001+ TST0002+ TST0004! TST0005!' && await barra() === '3 de 3 en el PDF' && !/Sail|Forsa/.test(await paraWhatsApp() + await hojas()),
      `con «Mostrar reservados y vendidos» se encuentran, pero no se pueden marcar para compartir (${await enLista()})`)
    // Se cae la reserva: vuelve solo a todo, con sus datos y su lugar en la selección. Se reserva otra vez con la ficha abierta: no se cierra
    const tocarFicha = (placa) => p.evaluate((pl) => [...document.querySelectorAll('.item-resumen')].find((x) => x.textContent.includes(pl)).click(), placa)
    const ponerEstado = async (v) => (await p.evaluateHandle(() => [...document.querySelectorAll('.item-inventario.abierta .campos-unidad label')].find((l) => l.querySelector('span')?.textContent === 'Estado').querySelector('select'))).asElement().select(v)
    await tocarFicha('TST0004')
    await ponerEstado('disponible')
    await verTodos()
    exigir(await esperar(() => document.querySelector('.barra-seleccion span').textContent === '4 de 4 en el PDF') && /Chevrolet Sail 2018 — \*\$9\.000\*/.test(await paraWhatsApp()) && /Sail/.test(await hojas()),
      'si la reserva se cae y pasa a Disponible, vuelve solo a la lista, al PDF y al texto, con su precio')
    await ponerEstado('reservado')
    const abiertoTrasReservar = await esperar(() => document.querySelector('.barra-seleccion span').textContent === '3 de 3 en el PDF') && !!(await p.$('.item-inventario.abierta .item-estado.reservado')) && !/Sail/.test(await paraWhatsApp())
    await tocarFicha('TST0004')
    exigir(abiertoTrasReservar && await enLista() === 'TS003A+ TST0001+ TST0002+', `al reservarlo su ficha sigue abierta, ya fuera del PDF; al cerrarla sale de la lista (${await enLista()})`)
    const sinFotoAntes = await p.$eval('.sin-foto-pdf', (x) => x.textContent).catch(() => '')

    // Una foto a cada disponible; con una por poner, el aviso dice cuál falta
    let sinUna = ''
    for (const placa of ['TST0001', 'TST0002', 'TS003A']) {
      if (placa === 'TS003A') sinUna = await p.$eval('.sin-foto-pdf', (x) => x.textContent).catch(() => '')
      await p.evaluate((pl) => [...document.querySelectorAll('.item-resumen')].find((x) => x.textContent.includes(pl)).click(), placa)
      const input = await p.waitForSelector('.item-inventario.abierta .gestor-fotos input[type=file]')
      await input.uploadFile(...(await fotosDistintas(p, 1)))
      await esperar(() => document.querySelectorAll('.item-inventario.abierta .miniaturas li').length === 1, undefined, 30000)
      await p.evaluate((pl) => [...document.querySelectorAll('.item-resumen')].find((x) => x.textContent.includes(pl)).click(), placa)
    }
    const sinFotoDespues = await p.$eval('.sin-foto-pdf', (x) => x.textContent).catch(() => '')
    console.log(`    antes: ${sinFotoAntes}\n    con una por poner: ${sinUna}\n    después: ${sinFotoDespues}`)
    // Ni el reservado ni el vendido van al PDF: no se avisa de sus fotos
    exigir(sinFotoAntes.startsWith('3 vehículos no tienen foto') && sinUna.startsWith('1 vehículo no tiene foto y sale sin ella en el PDF: Yamaha') && !/Kia|Hilux|Sail|Forsa/.test(sinUna) && sinFotoDespues === '',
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
    exigir(desc.startsWith('📲 Vendedor de Prueba: 0987.654.321\n\n') && desc.trim().endsWith('📲 0987.654.321'), 'el teléfono al inicio y al final, como en todas las descripciones')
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

    // Fotos con precio: se preparan solas al abrir la pestaña y se descargan juntas en UN .zip (v0.43.1: una por una, la app
    // instalada abría «Compartir» por cada foto). El .zip lo abre el lector de Python, independiente del de la app
    const cdp = await p.createCDPSession()
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: descargas })
    await p.evaluate(() => { navigator.canShare = () => false })
    await esperar(() => document.querySelector('.estado-fotos-precio')?.textContent === '2 de 2 listas.', undefined, 60000)
    const medidas = await p.$$eval('.fotos-precio img', (x) => Promise.all(x.map((i) => i.decode().then(() => `${i.naturalWidth}x${i.naturalHeight}`))))
    exigir(medidas.join() === '1080x1350,1080x1350', `las 2 fotos con precio se preparan solas, en 1080 × 1350: ${medidas.join(', ')}`)
    await pulsar('.feria button', 'Descargar las 2 fotos con precio')
    await esperar(() => /Listo: 2 fotos en un solo archivo \(fotos-con-precio-carros-\d{4}-\d{2}-\d{2}\.zip\)/.test(document.querySelector('.feria .aviso')?.textContent ?? ''), undefined, 30000)
    await esperar(() => false, undefined, 2000)
    const zipPrecio = bajadas(/^fotos-con-precio-carros-.*\.zip$/)
    const conPrecio = zipPrecio.length === 1 ? abrirZip(path.join(descargas, zipPrecio[0])) : []
    exigir(bajadas(/\.(zip|jpg)$/).length === 1 && conPrecio.length === 2 && /^precio-01-Kia/.test(conPrecio[0].nombre) && /^precio-02-Toyota/.test(conPrecio[1].nombre) && conPrecio.every((f) => f.jpeg && f.ancho === 1080 && f.alto === 1350),
      `las fotos con precio bajan en UN .zip que se abre bien, con las JPEG de 1080 × 1350 en el orden de la lista: ${JSON.stringify(conPrecio)}`)
    await pulsar('.feria button', 'Descargar las 2 fotos sin marco')
    await esperar(() => /Listo: 2 fotos en un solo archivo \(fotos-sin-marco-carros-/.test(document.querySelector('.feria .aviso')?.textContent ?? ''), undefined, 30000)
    await esperar(() => false, undefined, 2000)
    const zipSin = bajadas(/^fotos-sin-marco-carros-.*\.zip$/)
    const sinMarco = zipSin.length === 1 ? abrirZip(path.join(descargas, zipSin[0])) : []
    exigir(sinMarco.length === 2 && /^feria-01-Kia/.test(sinMarco[0].nombre) && /^feria-02-Toyota/.test(sinMarco[1].nombre) && sinMarco.every((f) => f.jpeg && f.bytes > 10000), `fotos sin marco en su .zip: ${JSON.stringify(sinMarco)}`)

    // Quedan guardadas en el teléfono (las 2 de carros y la de la moto): al cambiar el precio de uno, solo esa se vuelve a dibujar
    const guardadas = () => p.evaluate(() => new Promise((ok) => {
      const r = indexedDB.open('ap.pdf', 1)
      r.onsuccess = () => { const q = r.result.transaction('hojas').objectStore('hojas').getAllKeys(); q.onsuccess = () => ok(q.result.filter((k) => String(k).startsWith('img:'))) }
      r.onerror = () => ok([])
    }))
    const antes = await guardadas()
    await p.evaluate(() => { const u = JSON.parse(localStorage.getItem('ap.catalogo')); u.find((x) => x.placa === 'TST0002').precio = 11000; localStorage.setItem('ap.catalogo', JSON.stringify(u)) })
    await p.reload({ waitUntil: 'networkidle0' })
    await esperar(() => document.querySelector('.estado-fotos-precio')?.textContent === '2 de 2 listas.', undefined, 60000)
    const despues = await guardadas()
    const nuevas = despues.filter((k) => !antes.includes(k))
    exigir(antes.length === 3 && despues.length === 4 && nuevas.length === 1 && (await p.$eval('.feria .texto-feria', (x) => x.textContent)).includes('Kia Rio 1.4L 2016 ➜ $11.000'),
      `guardadas en el teléfono; con otro precio solo se rehace esa (antes ${antes.length}, después ${despues.length}, nuevas ${nuevas.length})`)

    await p.$eval('.feria', (x) => x.scrollIntoView()); await p.screenshot({ path: path.join(SALIDA, 'feria.png'), fullPage: true })
    exigir(await p.evaluate(() => Math.max(document.documentElement.scrollWidth, innerWidth) <= 391 && [...document.querySelectorAll('.barra nav button')].every((x) => x.getBoundingClientRect().right <= innerWidth)) && !errores.length,
      `sin desplazamiento horizontal, las 5 pestañas a la vista y sin errores${errores.length ? ': ' + errores.join(' | ') : ''}`)
  } catch (e) { fallar(e) }
  await b.close(); await app.cerrar()
  fs.rmSync(descargas, { recursive: true, force: true })
  terminar()
})()
