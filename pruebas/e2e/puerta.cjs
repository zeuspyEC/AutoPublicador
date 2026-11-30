// PUERTA FIJA con el runtime real de Cloudflare (wrangler dev) delante del servidor real (servidor.py):
// registro con secreto → la app entra solo por la puerta (catálogo, fotos y tiempo real por WebSocket) → si el servidor
// se apaga, la puerta lo dice claro → baja del servidor. Todo en este equipo, con datos y secreto de prueba.
//   node pruebas/e2e/puerta.cjs
const { spawn } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const RAIZ = path.resolve(__dirname, '../..')
const ORIGEN = 'http://127.0.0.1:8798'
const PUERTA = 'http://127.0.0.1:8787'
const SECRETO = 'secreto-de-prueba-e2e-0123456789abcdef'
const esperar = (ms) => new Promise((r) => setTimeout(r, ms))
async function listo(url, n = 120) { for (let i = 0; i < n; i++) { try { if ((await fetch(url, { signal: AbortSignal.timeout(3000) })).ok) return true } catch { /* arrancando */ } await esperar(500) } return false }

;(async () => {
  const fallos = []
  const exigir = (c, m) => { console.log(c ? 'ok   ' : 'FALLA', m); if (!c) fallos.push(m) }
  const datos = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-puerta-'))
  const py = path.join(RAIZ, 'servidor-local', '.venv', 'Scripts', 'python.exe')
  let origen = spawn(py, ['servidor.py'], { cwd: path.join(RAIZ, 'servidor-local'), env: { ...process.env, AP_PUERTO: '8798', AP_DATOS: datos, AP_PUERTA_SECRETO: SECRETO }, stdio: 'ignore' })
  // En pruebas la puerta acepta este servidor local (en producción solo túneles https *.trycloudflare.com)
  const trabajador = spawn('npx', ['wrangler', 'dev', '--port', '8787', '--ip', '127.0.0.1', '--var', `PUERTA_SECRETO:${SECRETO}`, '--var', 'ORIGENES_PUERTA:127.0.0.1.8798'],
    { cwd: path.join(RAIZ, 'servidor'), shell: true, stdio: 'ignore' })
  let ws
  try {
    exigir(await listo(`${ORIGEN}/salud`), 'servidor del negocio encendido (8798)')
    exigir(await listo(`${PUERTA}/_puerta/estado`), 'puerta encendida con el runtime de Cloudflare (8787)')
    const clave = fs.readFileSync(path.join(datos, 'clave.txt'), 'utf8').trim()
    const registro = (secreto, url = ORIGEN, metodo = 'POST') => fetch(`${PUERTA}/_puerta/registro`, { method: metodo, headers: { Authorization: `Bearer ${secreto}`, 'Content-Type': 'application/json' }, body: metodo === 'POST' ? JSON.stringify({ url }) : undefined })

    // 1) Registro: solo con el secreto
    exigir((await registro('secreto-falso')).status === 401, 'registro con secreto falso: 401')
    exigir((await registro(SECRETO, 'https://sitio-malo.com')).status === 400, 'registro de una dirección no permitida: 400')
    exigir((await registro(SECRETO)).status === 200, 'el servidor se registra con su secreto')
    const est = await (await fetch(`${PUERTA}/_puerta/estado`)).json()
    exigir(est.conectado === true && !JSON.stringify(est).includes('8798'), 'estado: conectado, sin revelar la dirección del servidor')

    // 2) La app entra por la puerta
    const salud = await (await fetch(`${PUERTA}/salud`)).json()
    exigir(/servidor propio/.test(salud.servicio), `salud llega desde el servidor del negocio (${salud.servicio})`)
    exigir((await fetch(`${PUERTA}/catalogo`)).status === 401, 'catálogo sin clave: 401')
    const cat = await fetch(`${PUERTA}/catalogo`, { headers: { 'X-Clave': clave } })
    exigir(cat.status === 200 && cat.headers.get('X-AP-Servidor') === '1', 'catálogo con clave por la puerta: 200 (marca del servidor)')

    // 3) Tiempo real por la puerta (WebSocket) + cambio hecho por la puerta
    const mensajes = []
    ws = new WebSocket(`${PUERTA.replace('http', 'ws')}/ws?clave=${encodeURIComponent(clave)}`)
    ws.onmessage = (m) => mensajes.push(String(m.data))
    for (let i = 0; i < 40 && !mensajes.some((m) => m.includes('hola')); i++) await esperar(250)
    exigir(mensajes.some((m) => m.includes('"hola"')), 'WebSocket por la puerta: conectado («hola»)')
    const put = await fetch(`${PUERTA}/catalogo/PBA1234`, { method: 'PUT', headers: { 'X-Clave': clave, 'Content-Type': 'application/json' }, body: JSON.stringify({ placa: 'PBA1234', precio: 9900 }) })
    exigir(put.ok, `guardar un vehículo por la puerta (${put.status})`)
    for (let i = 0; i < 40 && !mensajes.some((m) => m.includes('"unidad"')); i++) await esperar(250)
    exigir(mensajes.some((m) => m.includes('"unidad"') && m.includes('PBA1234')), 'el cambio llega en tiempo real por la puerta')

    // 4) Fotos por la puerta
    const jpg = fs.readFileSync(path.join(__dirname, 'fotos', 'prueba-1.jpg'))
    const sub = await fetch(`${PUERTA}/fotos/PBA1234`, { method: 'POST', headers: { 'X-Clave': clave, 'Content-Type': 'image/jpeg' }, body: jpg })
    const foto = sub.ok ? await sub.json() : null
    exigir(sub.status === 201 && foto?.url, `subir foto por la puerta (${sub.status})`)
    if (foto?.url) {
      const ver = await fetch(PUERTA + foto.url)
      exigir(ver.ok && /image\//.test(ver.headers.get('content-type')) && ver.headers.get('x-content-type-options') === 'nosniff', 'ver la foto por la puerta (imagen, nosniff)')
    }

    // 5) Servidor apagado → la puerta lo dice claro; las consultas de placas seguirían en el Worker
    ws.close(); origen.kill(); origen = null; await esperar(1500)
    const caido = await fetch(`${PUERTA}/catalogo`, { headers: { 'X-Clave': clave, Origin: 'https://zeuspyec.github.io' } })
    const cj = await caido.json().catch(() => ({}))
    exigir(caido.status === 503 && /no está disponible/.test(cj.error ?? ''), `servidor apagado: 503 «no está disponible» (${caido.status})`)
    exigir(caido.headers.get('access-control-allow-origin') === 'https://zeuspyec.github.io', 'el aviso llega a la app (CORS)')

    // 6) Baja: el servidor se quita de la puerta
    exigir((await registro(SECRETO, ORIGEN, 'DELETE')).status === 200, 'baja del servidor con su secreto')
    exigir((await (await fetch(`${PUERTA}/_puerta/estado`)).json()).conectado === false, 'estado: sin servidor')
  } catch (e) {
    fallos.push(e.message); console.log('FALLA', e.message)
  } finally {
    try { ws?.close() } catch { /* ya cerrado */ }
    origen?.kill()
    // wrangler corre en un cmd aparte en Windows: se cierra todo su árbol
    if (process.platform === 'win32') {
      spawn('taskkill', ['/pid', String(trabajador.pid), '/T', '/F'], { stdio: 'ignore' })
      // workerd puede quedar suelto: se cierra lo que escuche en el puerto de la puerta
      spawn('powershell', ['-NoProfile', '-Command', 'Get-NetTCPConnection -LocalPort 8787 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }'], { stdio: 'ignore' })
    } else trabajador.kill()
    await esperar(1500)
    try { fs.rmSync(datos, { recursive: true, force: true }) } catch { /* Windows suelta la base después */ }
  }
  console.log(fallos.length ? `\n${fallos.length} falla(s)` : '\nTodo bien')
  process.exit(fallos.length ? 1 : 0)
})()
