// Condiciones de red del ejecutor (no del monitor): retrasa la lista del catálogo y provoca fallos a propósito. Va entre el monitor y el servidor.
const http = require('http'), net = require('net')
function red(puerto, servidor) {
  const c = { alListar: null, falla: null } // alListar: () => promesa que retiene UNA respuesta de /catalogo · falla: (req, ctx) => acción
  const s = http.createServer((req, res) => {
    const ruta = new URL(req.url, 'http://x').pathname
    if (/^\/(consulta|amt)\//.test(ruta)) { req.resume(); return void setTimeout(() => { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end('{"error":"placa de prueba"}') }, 300) } // placas inventadas: no se molesta al SRI ni a la AMT
    const f = c.falla?.(req, ruta) ?? null
    if (f === 'no-llega') { req.resume(); return void req.on('end', () => res.destroy()) }
    if (f === 'confirma-sin-guardar') { req.resume(); return void req.on('end', () => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(req.method === 'DELETE' ? '{"ok":true}' : JSON.stringify({ placa: ruta.split('/')[2], precio: 5000, edicion: 1 })) }) }
    const retener = ruta === '/catalogo' && req.method === 'GET' && c.alListar ? c.alListar : null
    if (retener) c.alListar = null
    const sube = http.request({ host: '127.0.0.1', port: servidor, method: req.method, path: req.url, headers: f === 'otra-edicion' ? { ...req.headers, 'accept-encoding': 'identity' } : req.headers }, (r) => {
      const t = []
      r.on('data', (x) => t.push(x))
      r.on('end', async () => {
        let cuerpo = Buffer.concat(t)
        if (f === 'sin-respuesta') return // el servidor lo hizo y la respuesta no llega nunca
        if (f === 'otra-edicion') { const j = JSON.parse(cuerpo); cuerpo = Buffer.from(JSON.stringify({ ...j, edicion: 99 })) }
        if (retener) await retener()
        const h = { ...r.headers, 'content-length': cuerpo.length }; delete h['transfer-encoding']
        res.writeHead(r.statusCode, h); res.end(cuerpo)
      })
    })
    sube.on('error', () => res.destroy()); res.on('close', () => { if (f === 'sin-respuesta') sube.destroy() })
    req.pipe(sube)
  })
  s.on('upgrade', (req, a, cabeza) => {
    const u = net.connect(servidor, '127.0.0.1', () => { u.write(`${req.method} ${req.url} HTTP/1.1\r\n` + req.rawHeaders.reduce((t, x, i) => t + (i % 2 ? `: ${x}\r\n` : x), '') + '\r\n'); if (cabeza.length) u.write(cabeza); u.pipe(a); a.pipe(u) })
    const fin = () => { u.destroy(); a.destroy() }; u.on('error', fin); a.on('error', fin); u.on('close', fin); a.on('close', fin)
  })
  return new Promise((ok, mal) => { s.on('error', mal); s.listen(puerto, '127.0.0.1', () => ok({ ...{ cerrar: () => { s.close(); s.closeAllConnections() } }, control: c })) })
}
module.exports = { red }
