// Catálogo con el SERVIDOR PROPIO (servidor-local/servidor.py) como si fueran dos teléfonos distintos:
// conexión con clave → consultas reales SRI + ATM + AMT (kilometraje y RTV) → fotos guardadas en el servidor →
// los cambios de un teléfono aparecen en el otro al instante (WebSocket) → PDF con las fotos del servidor.
//   node pruebas/e2e/catalogo-servidor.cjs      (la AMT solo responde desde Ecuador)
const { spawn } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { abrirApp, navegador, placa, SALIDA } = require('./comun.cjs')
const AUTO = placa('MCW0516') // en vivo: la real de referencias/privado/placas.json

const CARPETA = path.resolve(__dirname, '../../servidor-local')
const PYTHON = path.join(CARPETA, process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python')
const PUERTO = 8791
const URL_SERVIDOR = `http://localhost:${PUERTO}`

;(async () => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-servidor-'))
  const servidor = spawn(PYTHON, ['servidor.py'], { cwd: CARPETA, env: { ...process.env, AP_PUERTO: String(PUERTO), AP_DATOS: datos }, stdio: 'ignore' })
  for (let i = 0; i < 40; i++) { try { if ((await fetch(`${URL_SERVIDOR}/salud`)).ok) break } catch { /* arrancando */ } await new Promise((r) => setTimeout(r, 250)) }
  const clave = fs.readFileSync(path.join(datos, 'clave.txt'), 'utf8').trim()
  const app = await abrirApp()
  const pagina = app.url.replace(/\/?$/, '/') + 'catalogo/'
  const { b, p, errores } = await navegador(pagina)
  // Página publicada (https) → servidor en este equipo: Chrome pide «acceso a la red local»; aquí se concede como lo haría la persona
  const permitirRedLocal = async (contexto) => {
    if (!pagina.startsWith('https:')) return
    const s = await b.target().createCDPSession()
    await s.send('Browser.grantPermissions', { origin: new URL(pagina).origin, permissions: ['loopbackNetwork'], ...(contexto ? { browserContextId: contexto } : {}) })
  }
  await permitirRedLocal()
  const fallos = []
  const exigir = (c, m) => { console.log(c ? 'ok   ' : 'FALLA', m); if (!c) fallos.push(m) }
  const esperar = (pg, f, arg, ms = 15000) => pg.waitForFunction(f, { timeout: ms, polling: 250 }, arg).then(() => true, () => false)
  const conectar = async (pg, conClave) => {
    await pg.evaluate(() => { document.querySelector('.conexion').open = true; document.querySelector('.conexion .avanzado').open = true })
    const url = await pg.$('#direccion-servidor'), cl = await pg.$('#clave-negocio')
    await url.click({ clickCount: 3 }); await url.type(URL_SERVIDOR)
    await cl.click({ clickCount: 3 }); await cl.type(conClave)
    await pg.evaluate(() => [...document.querySelectorAll('.conexion button')].find((x) => /conectar/i.test(x.textContent)).click())
  }

  try {
    // 1) Clave incorrecta → mensaje claro; correcta → conectado en tiempo real
    await p.reload({ waitUntil: 'networkidle0' })
    await conectar(p, 'clave-equivocada')
    exigir(await esperar(p, () => /clave no es correcta/.test(document.querySelector('.conexion')?.textContent ?? '')), 'clave incorrecta: lo dice claramente')
    await conectar(p, clave)
    exigir(await esperar(p, () => document.querySelector('.estado-conexion.conectado')), 'conectado al servidor propio (WebSocket)')

    // 2) Placas reales: PCQ5678 tiene revisiones en la AMT de Quito (kilometraje)
    await p.type('#lista-placas', `PCQ5678 -> 12.900\n${AUTO} -> 3.990`)
    await p.evaluate(() => [...document.querySelectorAll('button')].find((x) => x.textContent.startsWith('Agregar 2')).click())
    exigir(await esperar(p, () => /vehículos? agregados? con|de \d+ placas consultadas/.test(document.body.textContent), null, 240000), 'dos placas consultadas desde el servidor propio')
    const ficha = await p.evaluate(() => [...document.querySelectorAll('.h-ficha')].find((h) => h.textContent.includes('PCQ5678'))?.textContent ?? '')
    exigir(/Kilometraje[\d.]+ km \(RTV \d{2}\/\d{4}\)/.test(ficha), 'kilometraje de la última revisión técnica (AMT)')
    exigir(/Uso promedio[\d.]+ km por año/.test(ficha), 'uso promedio por año según las revisiones técnicas')
    exigir(/CarroceríaAutomóvil liviano/.test(ficha) && !/AUTOMOVIL|4 Tiempos/.test(ficha), 'tipo de la AMT con buen formato («Automóvil liviano»)')
    exigir(/Revisión técnica[A-Za-zá]+ · \d{2}\/\d{2}\/\d{4}/.test(ficha), 'resultado y fecha de la revisión técnica en la ficha')
    exigir(ficha.includes('verificados en 3 fuentes oficiales: SRI, ATM y AMT'), 'verificación con 3 fuentes (SRI, ATM y AMT)')
    const enServidor = await (await fetch(`${URL_SERVIDOR}/catalogo`, { headers: { 'X-Clave': clave } })).json()
    exigir(enServidor.unidades.length === 2 && enServidor.unidades.some((u) => u.amt?.encontrada), 'el catálogo quedó guardado en el servidor (con la AMT)')

    // 3) Otro teléfono (otro navegador, sin nada guardado) conectado al mismo servidor
    const ctx = await b.createBrowserContext()
    await permitirRedLocal(ctx.id)
    const q = await ctx.newPage()
    await q.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true })
    await q.goto(pagina, { waitUntil: 'networkidle0' })
    await conectar(q, clave)
    exigir(await esperar(q, () => document.querySelectorAll('.item-inventario').length === 2), 'el otro teléfono ve los 2 vehículos del servidor')

    // 4) Fotos subidas en el teléfono A aparecen en B sin recargar
    await p.bringToFront()
    await p.evaluate(() => [...document.querySelectorAll('.item-resumen')].find((x) => x.textContent.includes('PCQ5678')).click())
    const subir = await p.$('.gestor-fotos input[type=file]')
    await subir.uploadFile(...[1, 2, 3, 4, 5].map((i) => path.resolve(__dirname, `fotos/prueba-${i}.jpg`)))
    exigir(await esperar(p, () => document.querySelectorAll('.miniaturas li').length === 5, null, 30000), '5 fotos en pantalla al instante')
    // Se ven al instante marcadas «Subiendo…/Por subir» y quedan verificadas cuando el servidor las recibe
    exigir(await esperar(p, () => !document.querySelector('.item-inventario.abierta .estado-foto'), null, 60000), '5 fotos subidas y verificadas por el servidor')
    exigir(fs.readdirSync(path.join(datos, 'fotos', 'PCQ5678')).length === 5, 'las fotos están en la carpeta del servidor')
    exigir(await esperar(q, () => [...document.querySelectorAll('.item-chip')].some((c) => c.textContent.startsWith('5'))), 'el otro teléfono ve las 5 fotos al instante')

    // 5) Precio cambiado en A → B al instante; vehículo quitado en B → A al instante
    const precio = (await p.$$('.editor-unidad input.entrada'))[0]
    await precio.click({ clickCount: 3 }); await precio.type('12500')
    exigir(await esperar(q, () => [...document.querySelectorAll('.item-precio')].some((e) => e.textContent.endsWith('$12.500'))), 'precio nuevo en el otro teléfono al instante')
    await q.bringToFront()
    await q.evaluate((a) => { window.confirm = () => true; [...document.querySelectorAll('.item-resumen')].find((x) => x.textContent.includes(a)).click() }, AUTO)
    await q.evaluate(() => [...document.querySelectorAll('.editor-unidad button')].find((x) => x.textContent.startsWith('Quitar del catálogo')).click())
    exigir(await esperar(p, () => document.querySelectorAll('.item-inventario').length === 1), 'quitado en un teléfono → desaparece en el otro')

    // 6) PDF con las fotos del servidor: ficha + hoja de fotos
    await p.bringToFront()
    exigir(await esperar(p, () => document.querySelectorAll('.h-galeria figure').length === 4 && [...document.querySelectorAll('.h-fotos img, .h-foto img')].every((i) => i.complete && i.naturalWidth > 0), null, 20000), 'hoja de fotos con las 4 restantes, cargadas desde el servidor')
    const cdp = await p.createCDPSession()
    const carpeta = fs.mkdtempSync(path.join(SALIDA, 'pdf-srv-'))
    await cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: carpeta })
    await p.evaluate(() => [...document.querySelectorAll('button')].find((x) => x.textContent === 'Descargar PDF').click())
    await esperar(p, () => /PDF descargado|No se pudo/.test(document.body.textContent), null, 180000)
    const resultado = await p.evaluate(() => [...document.querySelectorAll('.exportar .aviso')].map((x) => x.textContent).join(' '))
    exigir(resultado.includes('PDF descargado'), `PDF generado (${resultado})`)
    for (let i = 0; i < 20 && !fs.readdirSync(carpeta).some((f) => f.endsWith('.pdf')); i++) await new Promise((r) => setTimeout(r, 250))
    const archivo = fs.readdirSync(carpeta).find((f) => f.endsWith('.pdf'))
    const txt = archivo ? fs.readFileSync(path.join(carpeta, archivo)).toString('latin1') : ''
    exigir((txt.match(/\/Type \/Page\b/g) ?? []).length === 3, `PDF con portada, ficha y hoja de fotos (${archivo})`)
    for (const [i, h] of (await p.$$('.hoja')).entries()) await h.screenshot({ path: path.join(SALIDA, `servidor-hoja-${i + 1}.png`) })
    fs.rmSync(carpeta, { recursive: true, force: true })
    exigir(!errores.length, `sin errores de JavaScript${errores.length ? ': ' + errores.join(' | ') : ''}`)
  } catch (e) {
    fallos.push(e.message)
    console.log('FALLA', e.message)
    await p.screenshot({ path: path.join(SALIDA, 'servidor-error.png'), fullPage: true }).catch(() => {})
  } finally {
    await b.close()
    app.cerrar()
    servidor.kill()
    await new Promise((r) => setTimeout(r, 500))
    fs.rmSync(datos, { recursive: true, force: true })
  }
  console.log(fallos.length ? `\n${fallos.length} FALLA(S)` : '\nCORRECTO')
  process.exit(fallos.length ? 1 : 0)
})()
