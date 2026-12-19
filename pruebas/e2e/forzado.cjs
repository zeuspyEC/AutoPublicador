// Romper la app a propósito (RC-34): lo guardado en el teléfono dañado, respuestas que no son del servidor y un error al dibujar.
// Nunca una página en blanco ni un mensaje técnico, la copia buena no se pisa y un cambio no sale de la cola sin confirmarse.
//   node pruebas/e2e/forzado.cjs      Necesita la app compilada (npm run build)
const { servidorLocal, navegador, comprobar } = require('./comun.cjs')
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))
const TECNICO = /undefined|\bNaN\b|\[object|Unexpected token|Failed to|is not a function|is not iterable|Cannot read|JSON/
const CLAVES = ['ap.ajustes', 'ap.borrador', 'ap.catalogo', 'ap.catalogo.fotosFuera', 'ap.catalogo.marca', 'ap.catalogo.seleccion', 'ap.grupoTitulo', 'ap.historial',
  'ap.migracion.ultima', 'ap.pdf', 'ap.perfil', 'ap.placas', 'ap.placas.equipo', 'ap.placas.recientes', 'ap.uso.cola', 'ap.vista', 'ap.placas.tema']
const DANADOS = ['{', 'null', '[]', '{}', '[null]', '123', '"x"', '[{}]', '{"a":1}']
const json = (body, status = 200) => ({ status, contentType: 'application/json', body })
const RESPUESTAS = {
  'página de un portal de Wi-Fi': { status: 200, contentType: 'text/html', body: '<html>Inicia sesión</html>' }, vacía: json(''), null: json('null'), '[]': json('[]'), '{}': json('{}'),
  cortada: json('{"unidades":[{"placa":"TST'), 500: json('{"error":"x"}', 500), 404: json('{}', 404), 429: json('{}', 429), 'listas null': json('{"unidades":null,"fotos":null}'),
  'vehículo null': json('{"unidades":[null],"fotos":{}}'), 'vehículo vacío': json('{"unidades":[{}],"fotos":{}}'), 'sin precio ni foto': json('{"unidades":[{"placa":"TST0001"}],"fotos":{"TST0001":[null]}}'),
}

;(async () => {
  const s = await servidorLocal(8792, { AP_ACTUALIZAR_DIARIO: '0' })
  const h = { 'X-Clave': s.clave, 'Content-Type': 'application/json', Origin: s.base }
  const { exigir, fallar, terminar } = comprobar('forzado', DANADOS.length * 3 + Object.keys(RESPUESTAS).length + 5)
  const { b, p, errores } = await navegador(s.base + '/AutoPublicador/catalogo/')
  const enServidor = async () => (await (await fetch(s.base + '/catalogo', { headers: h })).json()).unidades.find((u) => u.placa === 'TST0001')
  let responder = null, inicio = null
  try {
    await fetch(`${s.base}/catalogo/TST0001`, { method: 'PUT', headers: h, body: JSON.stringify({ placa: 'TST0001', precio: 3990, agregado: '2026-12-18' }) })
    await p.setBypassServiceWorker(true)
    await p.setRequestInterception(true)
    p.on('request', (q) => { const r = responder?.(new URL(q.url()).pathname, q.method()); void (r ? q.respond(r) : q.continue()) })
    /** Abre una página con esos datos en el teléfono y dice qué se ve mal ('' = bien). */
    const abrir = async (ruta, datos, espera, sabotear = false) => {
      if (inicio) await p.removeScriptToEvaluateOnNewDocument(inicio.identifier)
      inicio = await p.evaluateOnNewDocument((d, x) => { for (const [k, v] of Object.entries(d)) localStorage.setItem(k, v); if (x) Number.prototype.toLocaleString = () => { throw new Error('a propósito') } }, datos, sabotear)
      errores.length = 0
      await p.goto(`${s.base}/AutoPublicador/${ruta}`, { waitUntil: 'domcontentloaded', timeout: 30000 })
      await p.waitForFunction(() => document.querySelector('h1,h2') && document.body.innerText.length > 100, { timeout: 15000 }).catch(() => {})
      await dormir(espera)
      const v = await p.evaluate(() => ({ t: document.body.innerText, titulo: !!document.querySelector('h1,h2'), ancho: document.documentElement.scrollWidth }))
      return [!v.titulo && 'en blanco', TECNICO.exec(v.t)?.[0], /Algo falló al mostrar/i.test(v.t) && 'falló al dibujar', v.ancho > 391 && `ancho ${v.ancho}`].filter(Boolean).join(', ')
    }
    const conServidor = { 'ap.servidor': JSON.stringify({ url: s.base, clave: s.clave }) }
    const todas = (x) => Object.fromEntries(CLAVES.map((k) => [k, x]))
    for (const x of DANADOS) for (const ruta of ['', 'catalogo/', 'placas/']) {
      const mal = await abrir(ruta, { ...todas(x), ...(ruta ? conServidor : { 'ap.servidor': x }) }, 300)
      exigir(!mal, `Todo lo guardado dañado (${x}) en ${ruta || 'la app'}${mal && `: ${mal}`}`)
    }

    // Con la copia buena ya en el teléfono: pase lo que pase con el servidor, el vehículo se sigue viendo
    const sano = { ...todas('null'), ...conServidor }
    const seVe = () => p.waitForFunction(() => [...document.querySelectorAll('.item-resumen')].some((e) => e.textContent.replace('-', '').includes('TST0001')), { timeout: 15000 }).then(() => true, () => false)
    await abrir('catalogo/', sano, 300)
    exigir(await seVe(), 'El catálogo sano muestra el vehículo')
    for (const [nombre, r] of Object.entries(RESPUESTAS)) {
      responder = (ruta) => (ruta.startsWith('/AutoPublicador') ? null : r)
      const mal = await abrir('catalogo/', sano, 600)
      const propio = /^(vehículo (null|vacío))$/.test(nombre) // una lista válida sin ese vehículo: no verlo es lo correcto
      exigir(!mal && (propio || await seVe()), `El servidor responde ${nombre}: se trabaja con la copia${mal && `: ${mal}`}`)
      if (propio) { responder = null; await abrir('catalogo/', sano, 300); await seVe() }
    }

    // Un cambio mientras responde el portal del Wi-Fi: no se da por enviado y llega al servidor cuando vuelve
    responder = null
    await abrir('catalogo/', sano, 300)
    await seVe()
    let interceptados = 0
    responder = (ruta, metodo) => (ruta.startsWith('/AutoPublicador') || metodo === 'GET' ? null : (interceptados++, RESPUESTAS['página de un portal de Wi-Fi']))
    await p.evaluate(() => [...document.querySelectorAll('.item-resumen')].find((e) => e.textContent.replace('-', '').includes('TST0001')).click())
    const campo = await p.waitForFunction(() => [...document.querySelectorAll('label.campo')].find((l) => l.querySelector('span')?.textContent === 'Color')?.querySelector('input'), { timeout: 10000 })
    await campo.click({ clickCount: 3 })
    await campo.type('Verde')
    await p.keyboard.press('Tab')
    for (let i = 0; i < 40 && !interceptados; i++) await dormir(250)
    await dormir(800)
    exigir(interceptados > 0 && (await enServidor()).color !== 'Verde', `El portal contestó «200» al cambio y el servidor no lo tiene (${interceptados} intentos)`)
    responder = null
    await abrir('catalogo/', sano, 300)
    let llego = false
    for (let i = 0; i < 80 && !llego; i++) { llego = (await enServidor()).color === 'Verde'; if (!llego) await dormir(250) }
    exigir(llego, 'Al volver el servidor de verdad, el cambio se envía: no se perdió')

    // Un error no previsto al dibujar: se explica y hay salida, nunca una página en blanco
    await abrir('catalogo/', sano, 300, true)
    await p.waitForFunction(() => /Algo falló/i.test(document.body.innerText), { timeout: 15000 }).catch(() => {})
    const texto = await p.evaluate(() => document.body.innerText)
    exigir(/Algo falló al mostrar la página/i.test(texto) && /sigue aquí/.test(texto), 'Un error al dibujar se explica, sin página en blanco')
    exigir(!/a propósito/.test(texto), 'y no muestra el mensaje técnico')
  } catch (e) { fallar(e) } finally { await b.close(); await s.cerrar() }
  terminar()
})()
