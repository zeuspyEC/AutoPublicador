// La app servida por el SERVIDOR PROPIO (como en el teléfono): 1) una placa consultada solo por consultar en
// «Consulta de placas» queda en «Placas consultadas» de AutoPublicador, con la casilla visible en las dos páginas;
// 2) apagada la casilla, ya no se guarda; 3) el «enlace para tu equipo» (…/catalogo/#clave=…) conecta el catálogo al
// servidor sin configurar nada y quita la clave de la barra de direcciones.
//   node pruebas/e2e/placas-historial.cjs     (levanta su propio servidor con datos temporales en el puerto 8795)
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawn } = require('child_process')
const { navegador, placa } = require('./comun.cjs')

const PUERTO = 8795
const BASE = `http://127.0.0.1:${PUERTO}`
const RAIZ = path.resolve(__dirname, '../..')
const PLACA = placa('MCW0516') // en vivo: la real de referencias/privado/placas.json (un Chevrolet Corsa 2002)
const esperar = (ms) => new Promise((r) => setTimeout(r, ms))

;(async () => {
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-e2e-'))
  const py = path.join(RAIZ, 'servidor-local', '.venv', 'Scripts', 'python.exe')
  const srv = spawn(py, ['servidor.py'], { cwd: path.join(RAIZ, 'servidor-local'), env: { ...process.env, AP_PUERTO: String(PUERTO), AP_DATOS: datos, AP_APP: path.join(RAIZ, 'dist') }, stdio: 'ignore' })
  const fallos = []
  const exigir = (c, m) => { console.log(c ? 'ok   ' : 'FALLA', m); if (!c) fallos.push(m) }
  let b
  try {
    for (let i = 0; i < 40; i++) { try { if ((await fetch(`${BASE}/salud`)).ok) break } catch { /* aún no */ } await esperar(500) }
    const clave = fs.readFileSync(path.join(datos, 'clave.txt'), 'utf8').trim()
    const n = await navegador(`${BASE}/AutoPublicador/placas/`) // celular de 390 px
    b = n.b; const p = n.p
    // Teléfono del equipo: conectado a este servidor con su clave (desde la v0.21 las consultas también la piden)
    await p.evaluate((s) => localStorage.setItem('ap.servidor', JSON.stringify(s)), { url: BASE, clave })
    await p.reload({ waitUntil: 'networkidle0' })

    // 1) Consultar solo por consultar → queda en el historial
    exigir(await p.$eval('.casilla-historial input', (e) => e.checked), 'la casilla «Guardar cada placa consultada» viene marcada')
    await p.type('#placa', PLACA)
    await p.click('button[type=submit]')
    await p.waitForFunction(() => /Guardada en «Placas consultadas»|No se pudo guardar/.test(document.querySelector('.estado-guardado')?.textContent ?? ''), { timeout: 120000 })
    exigir(/Guardada/.test(await p.$eval('.estado-guardado', (e) => e.textContent)), 'la página confirma «Guardada en Placas consultadas»')
    const guardadas = await p.evaluate(() => JSON.parse(localStorage.getItem('ap.placas') ?? '[]'))
    exigir(guardadas.some((x) => x.placa === PLACA && x.resumen), `${PLACA} está en ap.placas con resumen (${guardadas[0]?.resumen ?? '—'})`)
    exigir(Math.max(...await p.evaluate(() => [document.documentElement.scrollWidth, innerWidth])) <= 391, 'sin desborde a 390 px')

    // 2) En AutoPublicador → Historial aparece, con la casilla
    await p.goto(`${BASE}/AutoPublicador/`, { waitUntil: 'networkidle0' })
    await p.evaluate(() => [...document.querySelectorAll('button, a')].find((x) => /Historial/.test(x.textContent))?.click())
    await p.waitForSelector('.casilla-consultas input', { timeout: 10000 })
    const enHistorial = await p.evaluate((pl) => [...document.querySelectorAll('.chapa')].some((c) => c.textContent === pl), PLACA)
    exigir(enHistorial, `Historial → Placas consultadas muestra ${PLACA}`)
    exigir(await p.$eval('.casilla-consultas input', (e) => e.checked), 'Historial: casilla activada por defecto')

    // 3) Apagarla en Historial → otra consulta ya no se guarda
    await p.click('.casilla-consultas input')
    await p.evaluate(() => localStorage.setItem('ap.placas', '[]'))
    await p.goto(`${BASE}/AutoPublicador/placas/`, { waitUntil: 'networkidle0' })
    exigir(!(await p.$eval('.casilla-historial input', (e) => e.checked)), 'la consulta de placas respeta la casilla apagada')
    await p.type('#placa', PLACA)
    await p.click('button[type=submit]')
    await p.waitForFunction(() => !/Consultando/.test(document.querySelector('button[type=submit]')?.textContent ?? ''), { timeout: 120000 })
    await esperar(3000)
    exigir((await p.evaluate(() => JSON.parse(localStorage.getItem('ap.placas') ?? '[]'))).length === 0, 'apagada: no se guarda nada')
    await p.evaluate(() => localStorage.removeItem('ap.placas.guardarConsultas'))

    // 4) Enlace para el equipo: conecta el catálogo al servidor y quita la clave de la barra
    await p.evaluate(() => localStorage.removeItem('ap.servidor'))
    await p.goto(`${BASE}/AutoPublicador/catalogo/#clave=${clave}`, { waitUntil: 'networkidle0' })
    const cfg = await p.evaluate(() => JSON.parse(localStorage.getItem('ap.servidor') ?? 'null'))
    exigir(cfg?.url === BASE && cfg?.clave === clave, 'el enlace guarda el servidor (esta misma dirección) y su clave')
    exigir(!p.url().includes('clave='), `la clave ya no está en la barra (${p.url()})`)
    await p.waitForFunction(() => /tiempo real/.test(document.querySelector('.estado-conexion')?.textContent ?? ''), { timeout: 15000 }).catch(() => null)
    exigir(/tiempo real/.test(await p.$eval('.estado-conexion', (e) => e.textContent)), 'el catálogo dice «Servidor del negocio · tiempo real»')

    // 5) Sin la clave en el enlace: se sugiere el servidor de esta página
    await p.evaluate(() => localStorage.removeItem('ap.servidor'))
    await p.goto(`${BASE}/AutoPublicador/catalogo/`, { waitUntil: 'networkidle0' })
    exigir(await p.evaluate((u) => [...document.querySelectorAll('.conexion input')].some((i) => i.value === u), BASE), 'sin clave: la dirección del servidor viene escrita')
    exigir(/Abriste el catálogo desde el servidor del negocio/.test(await p.evaluate(() => document.querySelector('.conexion')?.textContent ?? '')), 'sin clave: se explica qué escribir')
    exigir(n.errores.length === 0, `sin errores en la consola${n.errores.length ? ': ' + n.errores.join(' | ') : ''}`)
  } catch (e) {
    fallos.push(e.message); console.log('FALLA', e.message)
  } finally {
    await b?.close()
    srv.kill()
    await esperar(500)
    try { fs.rmSync(datos, { recursive: true, force: true }) } catch { /* Windows puede tardar en soltar la base */ }
  }
  console.log(fallos.length ? `\n${fallos.length} falla(s)` : '\nTodo bien')
  process.exit(fallos.length ? 1 : 0)
})()
