// Utilidades de las pruebas de punta a punta REALES: Chrome (puppeteer-core) contra la app compilada, un servidor del
// negocio de prueba (servidor.py con datos temporales: SRI, ATM y AMT reales desde esta PC) y Wikipedia en vivo.
// No se intercepta ni se simula nada.
const { spawn } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const puppeteer = require('puppeteer-core')

const RAIZ = path.resolve(__dirname, '../..')
const SALIDA = path.join(__dirname, 'salida')
fs.mkdirSync(SALIDA, { recursive: true })

// Placas de las pruebas EN VIVO. En el repositorio solo hay placas inventadas; para consultar de verdad el SRI y la ATM,
// cada inventada se cambia por una real desde un archivo local que NO se sube (referencias/privado/placas.json, por
// ejemplo {"MCW0516": "<placa real de un Chevrolet Corsa 2002>"}), igual que los nombres de apariencia.cjs.
// Sin ese archivo se usa la inventada: las comprobaciones de datos oficiales de esas placas fallan (no existen).
const PLACAS_REALES = (() => { try { return JSON.parse(fs.readFileSync(path.join(RAIZ, 'referencias/privado/placas.json'), 'utf8')) } catch { return {} } })()
const placa = (inventada) => PLACAS_REALES[inventada] ?? inventada
const conPlacasReales = Object.keys(PLACAS_REALES).length > 0
if (!conPlacasReales) console.log('aviso: sin referencias/privado/placas.json, las pruebas en vivo usan placas inventadas (no existen en el SRI)')

const CHROME = [process.env.CHROME, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((c) => c && fs.existsSync(c))

/**
 * Servidor del negocio de prueba: servidor.py con datos temporales en un puerto local, con su propia clave (la de
 * producción nunca se usa). Sirve la app compilada (dist) y hace las consultas reales al SRI, la ATM y la AMT.
 */
async function servidorLocal(puerto = 8797, entorno = {}, prefijo = 'ap-e2e-') {
  const base = `http://127.0.0.1:${puerto}`
  const responde = async () => { try { return (await fetch(`${base}/salud`)).ok } catch { return false } }
  // Otro servidor de prueba que quedó abierto respondería por este y la prueba leería datos ajenos: se avisa claro
  if (await responde()) throw new Error(`El puerto ${puerto} ya está ocupado (¿quedó abierto otro servidor de prueba?). Ciérralo y repite.`)
  // Los datos van un nivel adentro: el servidor deja junto a ellos lo que se puede regenerar (fotos procesadas, caché)
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), prefijo))
  const datos = path.join(carpeta, 'datos')
  const python = path.join(RAIZ, 'servidor-local', process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python')
  const encender = () => spawn(python, ['servidor.py'], { cwd: path.join(RAIZ, 'servidor-local'), env: { ...process.env, PYTHONIOENCODING: 'utf-8', AP_PUERTO: String(puerto), AP_DATOS: datos, AP_APP: path.join(RAIZ, 'dist'), ...entorno }, stdio: ['ignore', 'ignore', 'pipe'] })
  let errores = '', salio = null, srv
  const arrancar = async () => {
    salio = null
    srv = encender()
    srv.stderr.on('data', (d) => { errores = (errores + d).slice(-2000) })
    srv.on('exit', (c) => { salio = c ?? 'cortado' })
    // Hasta 60 s: en una PC ocupada (Chrome abriéndose, antivirus) Python puede tardar en arrancar
    let listo = false
    for (let n = 0; n < 120 && !listo && salio === null; n++) {
      listo = await responde()
      if (!listo) await new Promise((r) => setTimeout(r, 500))
    }
    if (!listo || !fs.existsSync(path.join(datos, 'clave.txt'))) {
      srv.kill()
      throw new Error(`El servidor de prueba no arrancó (${salio !== null ? `terminó con código ${salio}` : 'no respondió en 60 s'}).\n${errores.trim()}`)
    }
  }
  await arrancar()
  const clave = fs.readFileSync(path.join(datos, 'clave.txt'), 'utf8').trim()
  // Corte de golpe (como si Android cerrara el proceso) y vuelta a encender con los mismos datos
  const apagar = async () => { srv.kill('SIGKILL'); while (salio === null) await new Promise((r) => setTimeout(r, 50)) }
  const cortar = async () => { await apagar(); await arrancar() }
  const cerrar = async () => {
    srv.kill()
    borrarCarpeta(carpeta)
  }
  return { base, clave, datos, apagar, arrancar, cortar, cerrar }
}

/** Borra una carpeta temporal. Windows suelta la base un momento después de cerrar el servidor: se insiste unos 6 s. Antes se intentaba una
 *  sola vez y, con la PC ocupada, quedaban: 1.030 carpetas y 1 GB en Temp entre el 11 y el 24-dic-2026. */
function borrarCarpeta(carpeta) {
  try { fs.rmSync(carpeta, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) } catch (e) { console.log(`aviso: quedó sin borrar ${carpeta} (${e.code})`) }
}

// Servidor del negocio al que navegador() deja conectada la app (lo levanta abrirApp; con --url no hay).
let SERVIDOR_PRUEBA = null

/**
 * URL a probar: argumento --url (sin servidor de prueba: las consultas necesitan la clave del negocio de esa dirección),
 * o la app compilada servida aquí mismo con «vite preview» + un servidor del negocio de prueba para las consultas.
 */
async function abrirApp() {
  const i = process.argv.indexOf('--url')
  if (i > 0) return { url: process.argv[i + 1], cerrar: () => {} }
  const vite = spawn(process.execPath, [path.join(RAIZ, 'node_modules/vite/bin/vite.js'), 'preview', '--port', '4174', '--strictPort'], { cwd: RAIZ, stdio: 'ignore' })
  const url = 'http://localhost:4174/AutoPublicador/'
  for (let n = 0; n < 40; n++) {
    try { if ((await fetch(url)).ok) break } catch { /* aún arrancando */ }
    await new Promise((r) => setTimeout(r, 500))
  }
  const servidor = await servidorLocal()
  SERVIDOR_PRUEBA = { url: servidor.base, clave: servidor.clave }
  return { url, servidor, cerrar: () => { vite.kill(); void servidor.cerrar() } }
}

async function navegador(url) {
  if (!CHROME) throw new Error('No se encontró Chrome: indica su ruta con la variable CHROME')
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new' })
  const p = await b.newPage()
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
  const errores = []
  p.on('pageerror', (e) => errores.push(e.message))
  // Diagnóstico (no cuenta como comprobación): un «Attempted to use detached Frame» quiere decir que la página cambió de
  // documento en medio de una lectura. Queda en el registro cuándo navegó el frame principal y qué archivo de la app no llegó
  // (la app se recarga sola si no llega uno que se carga al usarse: recargarSiFalta.ts), para saber la causa de la próxima vez.
  const hora = () => new Date().toTimeString().slice(0, 8)
  p.on('framenavigated', (f) => { if (f === p.mainFrame()) console.error(`diag ${hora()} la página navegó a ${f.url()}`) })
  p.on('requestfailed', (r) => { if (/\.(js|css|html)(\?|$)/.test(r.url())) console.error(`diag ${hora()} no llegó ${r.url()} (${r.failure()?.errorText})`) })
  p.on('console', (m) => { if (/preloadError|dynamically imported/i.test(m.text())) console.error(`diag ${hora()} ${m.text()}`) })
  await p.goto(url, { waitUntil: 'networkidle0' })
  await p.evaluate((servidor) => {
    localStorage.clear()
    localStorage.setItem('ap.perfil', JSON.stringify({ nombre: 'Vendedor de Prueba', telefono: '0987654321', estiloTelefono: 'puntos', horario: '' }))
    if (servidor) localStorage.setItem('ap.servidor', JSON.stringify(servidor)) // como un teléfono del equipo con la clave del negocio
  }, SERVIDOR_PRUEBA)
  await p.reload({ waitUntil: 'networkidle0' })
  return { b, p, errores }
}

// Semilla de las fotos generadas: cada llamada da fotos nuevas (distintas de las anteriores)
let semillaFotos = 1
/**
 * n fotos JPEG distintas entre sí (1200×900, formas y colores al azar con semilla, como en migracion.cjs) en una carpeta
 * temporal. El servidor no guarda dos veces la misma foto (v0.22), así que subir muchas exige fotos de verdad distintas.
 */
async function fotosDistintas(p, n) {
  const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-fotos-'))
  process.on('exit', () => borrarCarpeta(carpeta)) // la prueba las usa hasta el final
  const desde = semillaFotos
  semillaFotos += n
  const datos = await p.evaluate((n, desde) => Array.from({ length: n }, (_, i) => {
    let s = (desde + i) * 9973
    const azar = () => { s = (s * 16807) % 2147483647; return s / 2147483647 }
    const g = document.createElement('canvas'); g.width = 1200; g.height = 900
    const cg = g.getContext('2d')
    for (let k = 0; k < 140; k++) { cg.fillStyle = `hsl(${Math.floor(azar() * 360)},${30 + Math.floor(azar() * 60)}%,${15 + Math.floor(azar() * 70)}%)`; cg.fillRect(azar() * 1200, azar() * 900, 40 + azar() * 500, 40 + azar() * 400) }
    return g.toDataURL('image/jpeg', 0.85).split(',')[1]
  }), n, desde)
  return datos.map((b64, i) => { const f = path.join(carpeta, `foto-${desde + i}.jpg`); fs.writeFileSync(f, Buffer.from(b64, 'base64')); return f })
}

const clic = (p, selector, texto) => p.evaluate((s, t) => [...document.querySelectorAll(s)].find((x) => x.textContent.trim().startsWith(t)).click(), selector, texto)
const guardar = (nombre, datos) => fs.writeFileSync(path.join(SALIDA, nombre), typeof datos === 'string' ? datos : JSON.stringify(datos, null, 1))

/** Textos con contraste insuficiente (WCAG AA: 4.5 normal, 3 grande o negrita ≥ 18.66px). */
const medirContraste = () => {
  const rgba = (s) => { const m = s.match(/rgba?\(([^)]+)\)/); if (!m) return null; const [r, g, b, a = 1] = m[1].split(/[ ,/]+/).filter(Boolean).map(Number); return { r, g, b, a } }
  const lum = ({ r, g, b }) => { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b) }
  const mezclar = (arriba, abajo) => ({ r: arriba.r * arriba.a + abajo.r * (1 - arriba.a), g: arriba.g * arriba.a + abajo.g * (1 - arriba.a), b: arriba.b * arriba.a + abajo.b * (1 - arriba.a), a: 1 })
  const fondo = (el) => {
    const capas = []
    for (let x = el; x; x = x.parentElement) { const c = rgba(getComputedStyle(x).backgroundColor); if (c && c.a > 0) { capas.push(c); if (c.a >= 1) break } }
    let f = rgba(getComputedStyle(document.body).backgroundColor) || { r: 255, g: 255, b: 255, a: 1 }
    for (const c of capas.reverse()) f = mezclar(c, f)
    return f
  }
  const malos = []
  let medidos = 0
  for (const el of document.querySelectorAll('body *')) {
    if (!['SCRIPT', 'STYLE'].includes(el.tagName) && [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) && el.value) {
      const cs = getComputedStyle(el), r = el.getBoundingClientRect()
      if (!r.width || !r.height || cs.visibility === 'hidden' || el.closest('[disabled], .solo-lectores, option')) continue
      if (/^[\p{Extended_Pictographic}\s️‍]+$/u.test(el.textContent.trim())) continue // solo emojis
      medidos++
      const t = rgba(cs.color), f = fondo(el)
      const c = mezclar(t, f), L1 = lum(c), L2 = lum(f)
      const ratio = (Math.max(L1, L2) + 0.05) / (Math.min(L1, L2) + 0.05)
      const tam = parseFloat(cs.fontSize), grande = tam >= 24 || (tam >= 18.66 && +cs.fontWeight >= 700)
      if (ratio < (grande ? 3 : 4.5)) malos.push(`${ratio.toFixed(2)} «${(el.value || el.textContent).trim().slice(0, 40)}» <${el.tagName.toLowerCase()} class="${el.className}">`)
    }
  }
  return medidos ? malos : ['no había ningún texto que medir']
}

module.exports = { ...require('../criterio.cjs'), abrirApp, servidorLocal, borrarCarpeta, navegador, clic, guardar, medirContraste, fotosDistintas, placa, conPlacasReales, SALIDA, CHROME }
