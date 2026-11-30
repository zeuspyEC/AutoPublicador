// App principal con el SERVIDOR PROPIO (el de prueba de comun.cjs; con --url, el de servidor-local en el puerto 8790): con la placa llega también la revisión
// técnica de la AMT de Quito. El kilometraje se llena solo (si el texto no lo trae) marcado «revisión técnica (AMT)»,
// sale en la publicación, y el panel muestra RTV, uso promedio y tipo. Si el texto ya trae kilometraje, se respeta.
//   node pruebas/e2e/amt-app.cjs [--url ...]      (con --url necesita servidor-local encendido: iniciar.bat)
const fs = require('fs')
const path = require('path')
const { abrirApp, navegador, clic, SALIDA } = require('./comun.cjs')


;(async () => {
  const app = await abrirApp()
  const SERVIDOR = app.servidor?.base ?? 'http://localhost:8790'
  const CLAVE = app.servidor?.clave ?? fs.readFileSync(path.resolve(__dirname, '../../servidor-local/datos/clave.txt'), 'utf8').trim()
  const { b, p, errores } = await navegador(app.url)
  const fallos = []
  const exigir = (c, m) => { console.log(c ? 'ok   ' : 'FALLA', m); if (!c) fallos.push(m) }
  const valorCampo = (etq) => p.evaluate((etq) => [...document.querySelectorAll('.form-vehiculo label.campo')].find((l) => l.querySelector('span')?.textContent.startsWith(etq))?.querySelector('input')?.value ?? '', etq)
  const etiquetaCampo = (etq) => p.evaluate((etq) => [...document.querySelectorAll('.form-vehiculo label.campo')].find((l) => l.querySelector('span')?.textContent.startsWith(etq))?.textContent ?? '', etq)
  const textos = () => p.evaluate(() => [...document.querySelectorAll('textarea')].map((t) => t.value).join('\n'))
  try {
    if (app.url.startsWith('https:')) {
      const s = await b.target().createCDPSession()
      await s.send('Browser.grantPermissions', { origin: new URL(app.url).origin, permissions: ['loopbackNetwork'] })
    }
    await p.evaluate((u, c) => localStorage.setItem('ap.servidor', JSON.stringify({ url: u, clave: c })), SERVIDOR, CLAVE)
    await p.reload({ waitUntil: 'networkidle0' })

    // 1) Texto sin kilometraje → se llena con el de la última RTV
    await p.type('textarea.entrada', 'nissan x-trail 12900')
    await p.type('.campo.placa input', 'PCQ5678')
    await clic(p, 'button', 'Generar publicación')
    const llego = await p.waitForFunction(() => document.body.innerText.includes('Revisión técnica (Quito)'), { timeout: 120000 }).then(() => true, () => false)
    exigir(llego, 'la revisión técnica de la AMT aparece en el panel de la placa')
    await new Promise((r) => setTimeout(r, 800))
    const panel = await p.evaluate(() => document.body.innerText)
    exigir(/Revisión técnica \(Quito\):\s*Aprobada el \d{2}\/\d{2}\/\d{4}/.test(panel), 'RTV con estado y fecha («Aprobada el …»)')
    exigir(/Uso promedio:\s*[\d.]+ km por año/.test(panel), 'uso promedio por año')
    exigir(/Tipo \(AMT\):\s*Automóvil liviano · motor de 4 tiempos/.test(panel), 'tipo con buen formato')
    exigir(/Revisiones técnicas en Quito:\s*\d+ presentadas desde \d{4}/.test(panel), 'cantidad de revisiones presentadas')
    const km = await valorCampo('Kilometraje')
    exigir(/^\d{5,6}$/.test(km), `kilometraje lleno con el de la RTV (${km})`)
    exigir((await etiquetaCampo('Kilometraje')).includes('revisión técnica (AMT)'), 'el campo dice de dónde salió: «revisión técnica (AMT)»')
    const kmTexto = (+km).toLocaleString('es-EC')
    exigir((await textos()).includes(kmTexto), `la publicación incluye el kilometraje (${kmTexto})`)
    await p.screenshot({ path: path.join(SALIDA, 'amt-app.png'), fullPage: true })

    // 2) Texto CON kilometraje → se respeta lo que escribió el vendedor
    await p.click('textarea.entrada', { clickCount: 3 })
    await p.keyboard.press('Backspace')
    await p.type('textarea.entrada', 'nissan x-trail 180000 km 12900')
    await clic(p, 'button', 'Generar publicación')
    await p.waitForFunction(() => document.body.innerText.includes('Revisión técnica (Quito)'), { timeout: 120000 }).catch(() => {})
    await new Promise((r) => setTimeout(r, 2500))
    exigir((await valorCampo('Kilometraje')) === '180000', 'si el texto trae kilometraje, se respeta (la AMT no lo pisa)')
    exigir(!errores.length, `sin errores de JavaScript${errores.length ? ': ' + errores.join(' | ') : ''}`)
  } catch (e) {
    fallos.push(e.message)
    console.log('FALLA', e.message)
  } finally {
    await b.close()
    app.cerrar()
  }
  console.log(fallos.length ? `\n${fallos.length} FALLA(S)` : '\nCORRECTO')
  process.exit(fallos.length ? 1 : 0)
})()
