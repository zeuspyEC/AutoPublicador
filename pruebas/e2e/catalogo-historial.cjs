// «Elegir del historial» en el catálogo: se trae UNA publicación (no todas), se traen las elegidas y se borra del historial
// la que ya no sirve (también una que ya se quitó del catálogo).   node pruebas/e2e/catalogo-historial.cjs [--url ...]
const { abrirApp, navegador } = require('./comun.cjs')

const pub = (placa, marca, modelo, anio, precio) => ({
  id: `pub-${placa}`, placa, fecha: new Date().toISOString(), titulo: `${marca} ${modelo} ${anio}`, descripcion: '', etiquetas: [],
  vehiculo: { marca, modelo, anio, precio, negociable: true, version: '', kilometraje: '', color: '', transmision: '', combustible: '' },
})
const HISTORIAL = [pub('TST4567', 'Kia', 'Rio', '2016', '7500'), pub('PRB0123', 'Toyota', 'Crown', '1985', '3990'), pub('XYZ9876', 'Suzuki', 'Forsa', '1990', '2200')]

;(async () => {
  const app = await abrirApp()
  const pagina = app.url.replace(/\/?$/, '/') + 'catalogo/'
  const { b, p, errores } = await navegador(pagina)
  p.on('dialog', (d) => d.accept())
  const fallos = []
  const exigir = (c, m) => { console.log(c ? 'ok   ' : 'FALLA', m); if (!c) fallos.push(m) }
  const esperar = (f, arg, ms = 30000) => p.waitForFunction(f, { timeout: ms, polling: 200 }, arg).then(() => true, () => false)
  const filas = () => p.$$eval('#del-historial li', (x) => x.map((e) => e.querySelector('.chapa').textContent))
  const enCatalogo = () => p.$$eval('.item-resumen', (x) => x.map((e) => e.textContent))

  try {
    await p.evaluate((h) => { localStorage.setItem('ap.historial', JSON.stringify(h)); localStorage.removeItem('ap.catalogo.unidades') }, HISTORIAL)
    await p.reload({ waitUntil: 'networkidle0' })
    const boton = () => p.evaluate(() => [...document.querySelectorAll('button')].find((x) => x.textContent.startsWith('Elegir del historial'))?.textContent ?? '')
    exigir((await boton()).includes('(3)'), 'ofrece elegir entre las 3 publicaciones del historial (no las trae todas de golpe)')
    await p.evaluate(() => [...document.querySelectorAll('button')].find((x) => x.textContent.startsWith('Elegir del historial')).click())
    exigir((await filas()).join() === 'TST4567,PRB0123,XYZ9876', 'lista cada publicación con su placa')

    // Traer UNA sola
    await p.click('button[aria-label="Traer PRB0123 al catálogo"]')
    exigir(await esperar(() => document.querySelectorAll('.item-resumen').length === 1), 'traer una: entra solo esa al catálogo')
    exigir((await enCatalogo())[0]?.includes('PRB0123'), 'la que entró es PRB0123')
    exigir(await esperar(() => document.querySelectorAll('#del-historial li').length === 2), 'y sale de la lista (quedan 2)')

    // Borrar del historial una que ya no sirve
    await p.click('button[aria-label="Borrar XYZ9876 del historial"]')
    exigir(await esperar(() => document.querySelectorAll('#del-historial li').length === 1), 'borrar del historial: desaparece de la lista')
    const ids = await p.evaluate(() => JSON.parse(localStorage.getItem('ap.historial')).map((x) => x.placa))
    exigir(ids.join() === 'TST4567,PRB0123', `y del historial guardado (${ids.join()})`)

    // Quitar PRB0123 del catálogo → vuelve a la lista del historial y se puede borrar también
    await p.evaluate(() => [...document.querySelectorAll('.item-resumen')].find((x) => x.textContent.includes('PRB0123')).click())
    await p.evaluate(() => [...document.querySelectorAll('.item-inventario.abierta button')].find((x) => /^Quitar del catálogo/.test(x.textContent.trim())).click())
    exigir(await esperar(() => !document.querySelector('.item-resumen')), 'quitada del catálogo')
    exigir(await esperar(() => [...document.querySelectorAll('#del-historial .chapa')].some((x) => x.textContent === 'PRB0123')), 'la quitada vuelve a aparecer en «Elegir del historial»')
    await p.click('button[aria-label="Borrar PRB0123 del historial"]')
    exigir(await esperar(() => ![...document.querySelectorAll('#del-historial .chapa')].some((x) => x.textContent === 'PRB0123')), 'y se puede borrar del historial')

    // Elegir con la casilla y traer las elegidas
    await esperar(() => !document.querySelector('progress'), undefined, 120000) // termina la consulta oficial de la anterior
    await p.evaluate(() => document.querySelector('#del-historial li input[type=checkbox]').click())
    await p.evaluate(() => [...document.querySelectorAll('#del-historial button')].find((x) => x.textContent.startsWith('Traer 1 elegida')).click())
    exigir(await esperar(() => [...document.querySelectorAll('.item-resumen')].some((x) => x.textContent.includes('TST4567'))), 'traer las elegidas con la casilla')
    exigir(await esperar(() => !document.querySelector('#del-historial li')), 'sin pendientes en el historial, la lista queda vacía')
    exigir(!errores.length, `sin errores de JavaScript${errores.length ? ': ' + errores.join(' | ') : ''}`)
  } catch (e) {
    exigir(false, e.message)
  } finally {
    await b.close()
    await app.cerrar()
    console.log(fallos.length ? `\n${fallos.length} FALLA(S)` : '\nCORRECTO')
    process.exit(fallos.length ? 1 : 0)
  }
})()
