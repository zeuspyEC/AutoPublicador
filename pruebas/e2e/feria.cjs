// «Feria de vehículos» en el catálogo: publicación general con los disponibles elegidos (títulos, descripción con el
// listado modelo · motor · año ➜ precio y el contacto de siempre) y las fotos principales de cada uno. Catálogo de prueba
// en este teléfono (placas inventadas, sin consultar fuentes).   node pruebas/e2e/feria.cjs [--url ...]
const fs = require('fs')
const path = require('path')
const { abrirApp, navegador, fotosDistintas, SALIDA, comprobar } = require('./comun.cjs')

const unidad = (placa, precio, manual, extra = {}) => ({ placa, precio, agregado: '2026-12-20T10:00:00.000Z', version: '', kilometraje: '', color: '', transmision: '', combustible: '',
  destacados: '', deudas: 'aparte', negociable: true, estado: 'disponible', manual, ...extra })
const UNIDADES = [
  unidad('TST0001', 28500, { marca: 'Toyota', modelo: 'Hilux', anio: '2014', cilindraje: '2.5', carroceria: 'Camioneta' }),
  unidad('TST0002', 11500, { marca: 'Kia', modelo: 'Rio', anio: '2016', cilindraje: '1.4', carroceria: 'Sedán' }, { precioAnterior: 12500 }),
  unidad('TS003A', 2300, { marca: 'Yamaha', modelo: 'FZ', anio: '2020', cilindraje: '150', carroceria: 'Moto' }),
  unidad('TST0004', 9000, { marca: 'Chevrolet', modelo: 'Sail', anio: '2018', cilindraje: '1.4' }, { estado: 'reservado' }),
  unidad('TST0005', 7000, { marca: 'Suzuki', modelo: 'Forsa', anio: '1990', cilindraje: '1.0' }, { estado: 'vendido' }),
]

;(async () => {
  const app = await abrirApp()
  const pagina = app.url.replace(/\/?$/, '/') + 'catalogo/'
  const { b, p, errores } = await navegador(pagina)
  p.on('dialog', (d) => d.accept())
  const { exigir, fallar, terminar } = comprobar('feria', 13)
  await b.defaultBrowserContext().overridePermissions(new URL(app.url).origin, ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write'])
  const esperar = (f, arg, ms = 20000) => p.waitForFunction(f, { timeout: ms, polling: 200 }, arg).then(() => true, () => false)
  const descargas = fs.mkdtempSync(path.join(SALIDA, 'feria-'))
  try {
    // Catálogo solo en este teléfono, con los 5 elegidos
    await p.evaluate((u) => {
      localStorage.removeItem('ap.servidor')
      localStorage.setItem('ap.catalogo', JSON.stringify(u))
      localStorage.setItem('ap.catalogo.seleccion', JSON.stringify(u.map((x) => x.placa)))
      localStorage.setItem('ap.perfil', JSON.stringify({ nombre: 'Vendedor de Prueba', telefono: '0987654321', estiloTelefono: 'puntos', horario: 'Todos los días de 08:30 a 17:30' }))
    }, UNIDADES)
    await p.reload({ waitUntil: 'networkidle0' })
    // El catálogo abre en «Carros» (pedido del dueño): la feria sigue el filtro de arriba, así que se elige «Todos»
    await esperar(() => document.querySelector('.tipo-vehiculo'))
    await p.evaluate(() => [...document.querySelectorAll('.tipo-vehiculo button')].find((x) => x.textContent.startsWith('Todos')).click())
    exigir(await esperar(() => document.querySelector('.feria .ayuda')?.textContent.startsWith('3 disponibles.')), 'la feria aparece con los 3 disponibles (sin el reservado ni el vendido)')
    // Cerrada hasta que se pide (no frena el catálogo): se abre
    await p.evaluate(() => [...document.querySelectorAll('.feria button')].find((x) => x.textContent === 'Armar la publicación').click())
    await esperar(() => document.querySelector('.feria .texto-feria'))

    const titulos = await p.$$eval('.feria .lista-titulos .texto-titulo', (x) => x.map((e) => e.textContent))
    console.log('    ' + titulos.join('\n    '))
    exigir(titulos[0] === '🚗 FERIA DE VEHÍCULOS AL NORTE DE QUITO 🔥 DESDE $2.300 · TODOS NEGOCIABLES 📲 0987.654.321', 'el primer título: feria, zona, desde el más barato, negociables y el número')
    exigir(titulos.length >= 8 && titulos.every((t) => t.includes('$2.300') && /0987\.654\.321$/.test(t) && [...t].length <= 100), `los ${titulos.length} títulos llevan el «desde», el número al final y caben en 100 caracteres`)

    const desc = await p.$eval('.feria .texto-feria', (x) => x.textContent)
    console.log('    ' + desc.split('\n').join('\n    '))
    exigir(desc.includes('ESTOS SON ALGUNOS DE LOS VEHÍCULOS QUE DISPONEMOS AHORA MISMO:\n🏍️ Yamaha FZ 150 cc 2020 ➜ $2.300\n🚗 Kia Rio 1.4L 2016 ➜ $11.500 (antes $12.500)\n🛻 Toyota Hilux 2.5L 2014 ➜ $28.500'),
      'el listado: modelo, motor y año con el precio a la derecha, de menor a mayor')
    exigir(!/Sail|Forsa|TST000|TS003A/.test(desc), 'ni el reservado, ni el vendido, ni ninguna placa')
    exigir(desc.includes('Escríbeme directo al WhatsApp y te lo envío: 0987.654.321') && desc.includes('📍 UBICACIÓN: Sector El Inca (Norte de Quito)') && desc.includes('👨‍💼 ASESOR: VENDEDOR DE PRUEBA') && desc.includes('⏰ HORARIO: Todos los días de 08:30 a 17:30'),
      'pide que escriban por el catálogo completo y cierra con el contacto de siempre (sector, horario, asesor)')

    // Copiar con negritas (portapapeles real)
    await p.evaluate(() => navigator.clipboard.writeText('(vacío)'))
    await p.evaluate(() => [...document.querySelectorAll('.feria button')].find((x) => x.textContent.trim().startsWith('Copiar descripción')).click())
    await new Promise((r) => setTimeout(r, 400))
    const pegado = (await p.evaluate(() => navigator.clipboard.readText())).replace(/\r\n/g, '\n')
    const normal = await p.evaluate((s) => s.replace(/[\u{1D400}-\u{1D7FF}]/gu, (x) => x.normalize('NFKC')), pegado)
    exigir(/[\u{1D5D4}-\u{1D7FF}]/u.test(pegado) && normal === desc && pegado.includes('0987.654.321'), 'se copia con negritas, el teléfono intacto y, sin ellas, idéntica a la vista')

    await p.evaluate(() => [...document.querySelectorAll('.feria .pestana')].find((x) => x.textContent.startsWith('Remate')).click())
    exigir((await p.$eval('.feria .texto-feria', (x) => x.textContent)).includes('TENEMOS VEHÍCULOS COMO LOS SIGUIENTES:\n▪️ Yamaha FZ 150 cc 2020 ➜ $2.300'), 'otra plantilla: «Tenemos vehículos como los siguientes» con su listado')
    exigir((await p.$eval('.feria', (x) => x.textContent)).includes('3 sin foto'), 'avisa cuántos no tienen foto')

    // Fotos principales: se suben a dos vehículos y se bajan juntas, en el orden de la lista
    for (const placa of ['TST0002', 'TS003A']) {
      await p.evaluate((pl) => [...document.querySelectorAll('.item-resumen')].find((x) => x.textContent.includes(pl)).click(), placa)
      const input = await p.waitForSelector('.item-inventario.abierta .gestor-fotos input[type=file]')
      await input.uploadFile(...(await fotosDistintas(p, 1)))
      await esperar(() => document.querySelectorAll('.item-inventario.abierta .miniaturas li').length === 1, undefined, 30000)
      await p.evaluate((pl) => [...document.querySelectorAll('.item-resumen')].find((x) => x.textContent.includes(pl)).click(), placa)
    }
    const cdp = await p.createCDPSession()
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: descargas })
    exigir(await esperar(() => [...document.querySelectorAll('.feria button')].some((x) => x.textContent.includes('Compartir las 2 fotos principales'))), 'ofrece las 2 fotos principales')
    // Sin menú de compartir (computadora): se descargan. En el celular abre «Compartir» con todas juntas (no se puede probar aquí)
    await p.evaluate(() => { navigator.canShare = () => false })
    await p.evaluate(() => [...document.querySelectorAll('.feria button')].find((x) => x.textContent.includes('fotos principales')).click())
    exigir(await esperar(() => /Listo: 2 fotos/.test(document.querySelector('.feria .aviso')?.textContent ?? ''), undefined, 30000), 'las 2 fotos quedan listas')
    await esperar(() => false, undefined, 2000)
    const bajadas = fs.readdirSync(descargas).filter((f) => /\.(jpg|png|webp)$/.test(f)).sort()
    exigir(bajadas.length === 2 && /^feria-01-Yamaha/.test(bajadas[0]) && /^feria-02-Kia/.test(bajadas[1]) && bajadas.every((f) => fs.statSync(path.join(descargas, f)).size > 10000), `fotos reales, en el orden de la lista: ${bajadas.join(', ')}`)

    await p.$eval('.feria', (x) => x.scrollIntoView()); await p.screenshot({ path: path.join(SALIDA, 'feria.png') })
    exigir(await p.evaluate(() => Math.max(document.documentElement.scrollWidth, innerWidth) <= 391) && !errores.length, `sin desplazamiento horizontal ni errores${errores.length ? ': ' + errores.join(' | ') : ''}`)
  } catch (e) { fallar(e) }
  await b.close(); await app.cerrar()
  fs.rmSync(descargas, { recursive: true, force: true })
  terminar()
})()
