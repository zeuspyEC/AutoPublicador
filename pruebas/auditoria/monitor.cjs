// Monitor independiente: un proceso aparte que mira a la vez la red (es el intermediario por el que pasa todo), el navegador (conexión
// propia por el protocolo de Chrome) y la base del servidor (solo lectura), y lo anota. No decide sobre la marcha ni recibe del
// ejecutor lo que este cree que pasó: solo el plan y en qué caso va. Al cerrar, veredicto.cjs juzga leyendo el archivo.
const http = require('http'), net = require('net'), path = require('path'), zlib = require('zlib')
const { DatabaseSync } = require('node:sqlite')
const { Registro, leer, cerrar } = require('./registro.cjs')
const { juzgar } = require('./veredicto.cjs')
const OBSERVADOR = require('fs').readFileSync(path.join(__dirname, 'observador.js'), 'utf8')

let reg, cfg, caso = null, db, proxy, reloj, cdp, cerrado = false, ultimo = Date.now()
const enCurso = new Map(), pendientes = new Set() // peticiones sin respuesta · operaciones en la cola del teléfono
const anotar = (fuente, tipo, d = {}) => { if (cerrado || !reg) return; if (fuente !== 'ejecutor') ultimo = Date.now(); return reg.anotar({ ejecucion: cfg.ejecucion, caso, fuente, tipo, ...d }) }

// ── Red ── Nunca se anota la clave del negocio ni el contenido completo: solo lo que identifica la operación.
let nPeticion = 0
function abrirRed() {
  proxy = http.createServer((req, res) => {
    const id = ++nPeticion, u = new URL(req.url, 'http://x'), [, raiz, placa] = u.pathname.split('/')
    const datos = { id, op: req.headers['x-operacion'] ?? null, metodo: req.method, ruta: u.pathname, placa: raiz === 'catalogo' && /^[A-Z0-9]{5,8}$/.test(placa ?? '') ? placa : null }
    const cuenta = !u.pathname.startsWith('/AutoPublicador/') // la app en sí (páginas y código) no es una operación
    if (cuenta) { enCurso.set(id, datos); anotar('red', 'peticion', datos) }
    const fin = (tipo, d) => { if (!enCurso.delete(id)) return; anotar('red', tipo, { id, op: datos.op, placa: datos.placa, ...d }) }
    const sube = http.request({ host: '127.0.0.1', port: cfg.servidor, method: req.method, path: req.url, headers: req.headers }, (r) => {
      res.writeHead(r.statusCode, r.rawHeaders)
      const trozos = []
      r.on('data', (x) => { trozos.push(x); res.write(x) })
      r.on('end', () => {
        res.end()
        let edicion
        if (datos.op) try { const c = Buffer.concat(trozos), g = r.headers['content-encoding']; edicion = JSON.parse(g === 'gzip' ? zlib.gunzipSync(c) : g === 'deflate' ? zlib.inflateSync(c) : c).edicion } catch { /* respuesta sin JSON: queda sin edición */ }
        if (cuenta) fin('respuesta', { estado: r.statusCode, completa: r.complete, bytes: trozos.reduce((n, x) => n + x.length, 0), edicion })
      })
      r.on('error', (e) => { fin('sin-respuesta', { texto: e.message }); res.destroy() })
    })
    sube.on('error', (e) => { fin('sin-respuesta', { texto: e.message }); res.destroy() })
    res.on('close', () => { if (!res.writableFinished) { fin('sin-respuesta', { texto: 'el navegador dejó de esperar' }); sube.destroy() } })
    req.pipe(sube)
  })
  proxy.on('upgrade', (req, s, cabeza) => { // tiempo real: pasa tal cual
    const u = net.connect(cfg.servidor, '127.0.0.1', () => {
      u.write(`${req.method} ${req.url} HTTP/1.1\r\n` + req.rawHeaders.reduce((t, x, i) => t + (i % 2 ? `: ${x}\r\n` : x), '') + '\r\n'); if (cabeza.length) u.write(cabeza)
      u.pipe(s); s.pipe(u)
    })
    anotar('red', 'tiempo-real', { abierto: true })
    const fin = () => { u.destroy(); s.destroy() }
    u.on('error', fin); s.on('error', fin); u.on('close', fin); s.on('close', fin)
  })
  return new Promise((ok, mal) => { proxy.on('error', mal); proxy.listen(cfg.puerto, '127.0.0.1', ok) })
}

// ── Base ── Conexión de solo lectura. Cada lectura es una transacción corta: en WAL ve una foto consistente y no frena a quien escribe.
let version = null, desdeCambio = 0, vistas = new Set()
function abrirBase() {
  db = new DatabaseSync(cfg.base, { readOnly: true })
  db.exec('PRAGMA query_only = 1')
  desdeCambio = db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM cambios').get().n
  vistas = new Set(db.prepare('SELECT id FROM operaciones').all().map((x) => x.id))
  reloj = setInterval(() => { try { const v = db.prepare('PRAGMA data_version').get().data_version; if (v !== version) { version = v; leerBase('cambio') } } catch (e) { anotar('base', 'lectura-fallida', { texto: e.message }) } }, 20)
}
function leerBase(motivo) {
  db.exec('BEGIN')
  let unidades, cambios, ops
  try {
    unidades = db.prepare("SELECT placa, json_extract(datos, '$.edicion') AS edicion FROM unidades ORDER BY placa").all().map((x) => ({ ...x }))
    cambios = db.prepare('SELECT id, placa, tipo FROM cambios WHERE id > ? ORDER BY id').all(desdeCambio).map((x) => ({ ...x }))
    ops = db.prepare('SELECT id, estado FROM operaciones').all().map((x) => ({ ...x }))
  } finally { db.exec('COMMIT') }
  if (cambios.length) desdeCambio = cambios.at(-1).id
  const operaciones = ops.filter((x) => !vistas.has(x.id)); for (const o of operaciones) vistas.add(o.id)
  anotar('base', 'estado', { motivo, unidades, cambios, operaciones })
}

// ── Navegador ── Protocolo de Chrome a mano, por su propia conexión: no usa la del ejecutor.
function abrirNavegador() {
  return new Promise((ok, mal) => {
    const ws = new WebSocket(cfg.navegador), espera = new Map(); let n = 0
    cdp = { pagina: null, cerrar: () => ws.close(), pedir: (method, params = {}, sessionId) => new Promise((si, no) => { const id = ++n; espera.set(id, [si, no]); try { ws.send(JSON.stringify({ id, method, params, sessionId })) } catch (e) { espera.delete(id); no(e) } }) }
    ws.onopen = () => ok(); ws.onerror = () => mal(new Error('no se pudo conectar al navegador'))
    ws.onclose = () => { for (const [, no] of espera.values()) no(new Error('navegador cerrado')); espera.clear(); if (!cerrado) anotar('navegador', 'incidente', { texto: 'se cerró el navegador' }) }
    ws.onmessage = (m) => {
      const x = JSON.parse(m.data)
      if (x.id) { const e = espera.get(x.id); espera.delete(x.id); if (x.error) e?.[1](new Error(x.error.message)); else e?.[0](x.result); return }
      if (x.method === 'Runtime.bindingCalled' && x.params.name === '__auditoria') {
        const { tipo, ...d } = JSON.parse(x.params.payload)
        if (tipo === 'anotada') pendientes.add(d.op); else if (tipo === 'retirada') pendientes.delete(d.op)
        anotar('navegador', tipo, d)
      } else if (x.method === 'Inspector.targetCrashed') anotar('navegador', 'incidente', { texto: 'la página se cayó' })
      else if (x.method === 'Target.detachedFromTarget') anotar('navegador', 'incidente', { texto: 'la página se cerró' })
    }
  })
}
async function observar() {
  const { targetInfos } = await cdp.pedir('Target.getTargets')
  const pag = targetInfos.filter((x) => x.type === 'page'); if (pag.length !== 1) throw new Error(`se esperaba una página y hay ${pag.length}`)
  const { sessionId: s } = await cdp.pedir('Target.attachToTarget', { targetId: pag[0].targetId, flatten: true })
  cdp.pagina = s
  await cdp.pedir('Inspector.enable', {}, s); await cdp.pedir('Page.enable', {}, s); await cdp.pedir('Runtime.enable', {}, s)
  await cdp.pedir('Runtime.addBinding', { name: '__auditoria' }, s)
  await cdp.pedir('Page.addScriptToEvaluateOnNewDocument', { source: OBSERVADOR }, s)
}

// Mira la pantalla y la base cuando YA no queda nada pendiente. El tiempo solo dice cuándo rendirse: rendirse nunca es aprobar.
async function asentar(motivo, limite) {
  const desde = Date.now(), QUIETO = 1000, pausa = (ms) => new Promise((r) => setTimeout(r, ms))
  const falta = () => [...enCurso.values()].map((x) => `${x.metodo} ${x.ruta} sin respuesta`).concat(pendientes.size ? [`${pendientes.size} cambio(s) en la cola del teléfono`] : [])
  while ((falta().length || Date.now() - ultimo < QUIETO) && Date.now() - desde < limite) await pausa(20)
  const pend = falta(), logrado = !pend.length && Date.now() - ultimo >= QUIETO
  anotar('monitor', 'asentamiento', { motivo, logrado, pendiente: logrado ? undefined : pend.join(' · ') || 'no dejó de haber cambios', ms: Date.now() - desde })
  try { const { result } = await Promise.race([cdp.pedir('Runtime.evaluate', { expression: 'window.__auditoriaLeer?.()', returnByValue: true }, cdp.pagina), pausa(5000).then(() => { throw new Error('la página no contestó') })]); anotar('navegador', 'pantalla', { motivo, ...(result.value ?? { placas: null, documento: null }) }) } catch (e) { anotar('navegador', 'incidente', { texto: `no se pudo mirar la pantalla: ${e.message}` }) }
  try { leerBase(motivo) } catch (e) { anotar('base', 'incidente', { texto: `no se pudo leer la base: ${e.message}` }) }
}

function terminar(motivo) {
  if (cerrado || !reg) return null
  const u = process.resourceUsage()
  anotar('monitor', 'fin', { motivo, cpuMs: Math.round((u.userCPUTime + u.systemCPUTime) / 1000), memoriaMB: Math.round(u.maxRSS / 1024), vivoMs: Math.round(process.uptime() * 1000) })
  cerrado = true; clearInterval(reloj); reg.terminar(); try { db?.close() } catch { /* ya cerrada */ }
  const j = juzgar(cfg.carpeta, cfg.ejecucion, true), r = leer(reg.archivo)
  const resumen = { resultado: motivo === 'completa' ? j.resultado : j.resultado === 'FALLIDO' ? 'FALLIDO' : 'INCONCLUSO', cuentas: j.cuentas, problemas: j.problemas }
  cerrar(cfg.carpeta, { ejecucion: cfg.ejecucion, motivo, eventos: r.eventos.length, ultimo: r.ultimo, sha: r.sha, huella: cfg.huella, version: cfg.version, commit: cfg.commit, config: cfg.config, ...resumen, casos: j.casos.map((c) => ({ caso: c.caso, accion: c.accion, placa: c.placa, momento: c.momento, msReal: c.etapas.recarga?.ms, resultado: c.resultado, razon: c.razon || undefined })) })
  return resumen
}

const ORDENES = {
  async iniciar(m) {
    cfg = m; reg = new Registro(path.join(cfg.carpeta, `${cfg.ejecucion}.jsonl`))
    anotar('monitor', 'inicio', { version: cfg.version, commit: cfg.commit, huella: cfg.huella, arbolModificado: cfg.modificado, config: cfg.config, node: process.version, navegador: cfg.chrome, pid: process.pid })
    abrirBase(); await abrirRed(); await abrirNavegador(); await observar()
  },
  plan: (m) => anotar('ejecutor', 'plan', { casos: m.casos }),
  caso(m) { caso = m.caso; anotar('ejecutor', 'caso-inicio') },
  'caso-fin'() { anotar('ejecutor', 'caso-fin'); caso = null; pendientes.clear() },
  asentar: (m) => asentar(m.motivo, m.limite ?? 15000),
  incidente: (m) => anotar('ejecutor', 'incidente', { texto: m.texto }),
  huella: (m) => anotar('ejecutor', 'huella', { huella: m.huella }),
  cerrar: () => terminar('completa'),
}
process.on('message', async (m) => {
  try { const r = await ORDENES[m.que](m); process.send({ id: m.id, r: r ?? null }) } catch (e) { anotar('monitor', 'incidente', { texto: `${m.que}: ${e.message}` }); process.send({ id: m.id, error: e.message }) }
  if (m.que === 'cerrar') { cdp?.cerrar(); proxy?.close(); proxy?.closeAllConnections?.(); process.disconnect() }
})
// Si el ejecutor muere, la ejecución queda cerrada como interrumpida: nunca aprobada
process.on('disconnect', () => { terminar('interrumpida'); process.exit(0) })
