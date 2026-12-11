// Ejecutor: agrega y quita vehículos mientras la lista se recarga. Solo actúa; NO juzga: quien observa es monitor.cjs y quien decide, veredicto.cjs.
//   node vehiculos.cjs --arbol RUTA --etiqueta NOMBRE [--agregar 4] [--quitar 2] [--hueco 0] [--aceptado 0] [--carpeta RUTA] [--puerto 8830] [--sin-monitor]
// Sale con 0 (APROBADO), 1 (FALLIDO) o 2 (INCONCLUSO). --agregar/--quitar: vueltas por cada uno de los 17 momentos. --hueco: casos con el toque
// justo entre que la app lee su cola y dibuja la lista (ahí el clic tiene que ser por código; en los demás es entrada real del navegador). --aceptado: la lista pedida antes del toque
// llega cuando el servidor YA aceptó el cambio: es una respuesta vieja y no puede deshacerlo en pantalla, ni un instante (RC-21).
const fs = require('fs'), path = require('path'), crypto = require('crypto'), { fork, execFileSync } = require('child_process')
const { red } = require('./red.cjs')
const MOMENTOS = [-100, -50, -30, -20, -10, -5, 0, 2, 5, 8, 12, 16, 20, 30, 40, 60, 100]
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))

/** Huella de lo compilado (dist) y de repositorio.ts: la misma cuenta que se usó en las mediciones anteriores. */
function huella(arbol) {
  const h = crypto.createHash('sha256'), dist = path.join(arbol, 'dist')
  for (const f of fs.readdirSync(dist, { recursive: true }).map(String).sort()) { const r = path.join(dist, f); if (fs.statSync(r).isFile()) h.update(f.replace(/\\/g, '/')).update(fs.readFileSync(r)) }
  return h.update(fs.readFileSync(path.join(arbol, 'src/catalogo/repositorio.ts'))).digest('hex').slice(0, 16)
}
function commit(arbol) {
  try { const g = (...a) => execFileSync('git', ['-C', arbol, ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); if (path.resolve(g('rev-parse', '--show-toplevel')) !== path.resolve(arbol)) return { commit: null, modificado: null }; return { commit: g('rev-parse', 'HEAD'), modificado: g('status', '--porcelain', '--untracked-files=no').split('\n').filter(Boolean).map((x) => x.trim()) } } catch { return { commit: null, modificado: null } }
}

async function ejecutar(o) {
  const arbol = path.resolve(o.arbol), { servidorLocal, CHROME } = require(path.join(arbol, 'pruebas/e2e/comun.cjs')), puppeteer = require(require.resolve('puppeteer-core', { paths: [arbol] }))
  const base = o.puerto ?? 8830, carpeta = path.resolve(o.carpeta); fs.mkdirSync(carpeta, { recursive: true })
  const casos = []; let num = 1000
  for (const accion of ['agregar', 'quitar']) {
    for (const momento of MOMENTOS) for (let v = 1; v <= (o[accion] ?? 0); v++) casos.push({ accion, momento, vuelta: v })
    for (let v = 1; v <= (o.hueco ?? 0); v++) casos.push({ accion, momento: 'hueco', vuelta: v })
    for (let v = 1; v <= (o.aceptado ?? 0); v++) casos.push({ accion, momento: 'aceptado', vuelta: v })
  }
  if (o.casos) casos.splice(0, casos.length, ...o.casos)
  casos.forEach((c, i) => { c.caso = i + 1; c.placa = (c.accion === 'agregar' ? 'TSA' : 'TSQ') + ++num })
  const ejecucion = `${o.etiqueta}-${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}-${crypto.randomBytes(3).toString('hex')}`
  const cpu = o.cpu ?? 4, propios = [] // tiempos que mide el ejecutor, solo para comparar con y sin monitor
  const s = await servidorLocal(base, { AP_ACTUALIZAR_DIARIO: '0' }), r = await red(base + 1, base)
  const b = await puppeteer.launch({ executablePath: CHROME, headless: 'new' }), p = (await b.pages())[0]
  await p.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true })
  p.on('dialog', (d) => void d.accept().catch(() => {}))
  let m = null, pedir = async () => null, resumen = null
  const origen = `http://127.0.0.1:${o.sinMonitor ? base + 1 : base + 2}`, h = { 'X-Clave': s.clave, 'Content-Type': 'application/json', Origin: s.base }
  const poner = async (x) => { const a = await fetch(`${s.base}/catalogo/${x}`, { method: 'PUT', headers: h, body: JSON.stringify({ placa: x, precio: 5000, agregado: '2026-12-10' }) }); if (!a.ok) throw new Error('no se pudo preparar ' + x) }
  const quitar = (x) => fetch(`${s.base}/catalogo/${x}`, { method: 'DELETE', headers: h })
  const ctx = { s, r, b, p, poner, quitar, dormir, monitor: () => m }
  try {
    await poner('TST0001')
    if (!o.sinMonitor) {
      m = fork(path.join(__dirname, 'monitor.cjs'), { stdio: ['ignore', 'inherit', 'inherit', 'ipc'], execArgv: ['--no-warnings'] })
      const espera = new Map(); let n = 0
      m.on('message', (x) => { const e = espera.get(x.id); espera.delete(x.id); if (x.error) e?.[1](new Error('monitor: ' + x.error)); else e?.[0](x.r) })
      m.on('exit', () => { for (const [, no] of espera.values()) no(new Error('el monitor se detuvo')); espera.clear(); m.fuera = true })
      pedir = (que, d = {}) => new Promise((si, no) => { if (m.fuera) return no(new Error('el monitor se detuvo')); const id = ++n; espera.set(id, [si, no]); m.send({ que, id, ...d }) })
      await pedir('iniciar', { ejecucion, carpeta, servidor: base + 1, puerto: base + 2, base: path.join(s.datos, 'autopublicador.db'), navegador: b.wsEndpoint(), chrome: await b.version(),
        version: JSON.parse(fs.readFileSync(path.join(arbol, 'package.json'), 'utf8')).version, ...commit(arbol), huella: huella(arbol),
        config: { exigirConfiable: !casos.some((c) => c.momento === 'hueco'), cpu, agregar: o.agregar ?? 0, quitar: o.quitar ?? 0, hueco: o.hueco ?? 0, aceptado: o.aceptado ?? 0, momentos: MOMENTOS, provocado: o.provocado ?? undefined } })
      await pedir('plan', { casos })
    }
    if (casos.some((c) => c.momento === 'hueco')) await p.evaluateOnNewDocument(() => { // solo para estos casos: el clic, dentro del hueco
      const leer = IDBObjectStore.prototype.getAll
      IDBObjectStore.prototype.getAll = function (...a) { const q = leer.apply(this, a); if (window.enHueco && this.name === 'cola') { const f = window.enHueco; window.enHueco = null; q.addEventListener('success', f) } return q }
      const real = window.fetch
      window.fetch = async (...a) => { const x = await real(...a); if (window.armado && new URL(String(a[0]), location.href).pathname === '/catalogo' && !a[1]?.method) { await x.clone().text(); window.enHueco = window.armado; window.armado = null } return x }
    })
    await p.goto(origen + '/AutoPublicador/catalogo/', { waitUntil: 'networkidle0' })
    await p.evaluate((x) => { localStorage.setItem('ap.perfil', JSON.stringify({ nombre: 'Vendedor de Prueba', telefono: '0987654321', estiloTelefono: 'puntos', horario: '' })); localStorage.setItem('ap.servidor', JSON.stringify(x)) }, { url: origen, clave: s.clave })
    const c = await p.createCDPSession(), freno = (rate) => c.send('Emulation.setCPUThrottlingRate', { rate })
    const boton = async (accion) => { const e = await p.evaluateHandle((a) => a === 'agregar' ? [...document.querySelectorAll('button')].find((x) => x.textContent.startsWith('Agregar 1')) : [...document.querySelectorAll('.editor-unidad button')].find((x) => x.textContent.startsWith('Quitar del catálogo')), accion); const el = e.asElement(); if (!el) throw new Error('no está el botón de ' + accion); return el }
    for (const k of casos) {
      if (o.omitir?.includes(k.caso)) continue
      await pedir('caso', { caso: k.caso })
      try {
        await freno(1)
        if (k.accion === 'quitar') await poner(k.placa)
        await p.reload({ waitUntil: 'networkidle0' }); await p.waitForSelector('.item-inventario', { timeout: 15000 })
        await pedir('asentar', { motivo: 'previo' })
        if (k.accion === 'agregar') await p.type('#lista-placas', `${k.placa} -> 5000`)
        else { await p.evaluate((x) => [...document.querySelectorAll('.item-resumen')].find((e) => e.textContent.replace('-', '').includes(x)).click(), k.placa); await p.waitForSelector('.editor-unidad') }
        const el = await boton(k.accion); await el.evaluate((x) => x.scrollIntoView({ block: 'center', behavior: 'instant' })); await dormir(150)
        const { x, y } = await el.clickablePoint()
        await o.antes?.(k, ctx)
        await freno(cpu)
        const t = p.evaluate((a, placa) => new Promise((si) => { // tiempo del clic a verlo en pantalla, contado por la página
          let d = null; addEventListener('click', () => { d ??= performance.now() }, { capture: true, once: true })
          const esta = () => [...document.querySelectorAll('.item-inventario')].some((e) => e.textContent.replace('-', '').includes(placa))
          const f = () => { if (d !== null && esta() === (a === 'agregar')) si(Math.round((performance.now() - d) * 10) / 10); else requestAnimationFrame(f) }; f(); setTimeout(() => si(null), 8000)
        }), k.accion, k.placa).catch(() => null)
        const toque = new Promise((si, no) => {
          const tocar = () => (o.sinToque ? Promise.resolve() : p.touchscreen.tap(x, y)).then(si, no)
          if (k.momento === 'hueco') return si()
          if (k.momento === 'aceptado') r.control.alListar = async () => {
            setTimeout(tocar, 50)
            for (let n = 0; n < 200; n++) { await dormir(25); if ((await (await fetch(s.base + '/catalogo', { headers: h })).json()).unidades.some((u) => u.placa === k.placa) === (k.accion === 'agregar')) break }
            await dormir(250) // que la app reciba la respuesta de su cambio antes que la lista
          }
          else r.control.alListar = async () => { setTimeout(tocar, 300 + k.momento); await dormir(300) }
        })
        if (k.momento === 'hueco' && !o.sinToque) await p.evaluate((a) => { window.confirm = () => true; const f = () => (a === 'agregar' ? [...document.querySelectorAll('button')].find((x) => x.textContent.startsWith('Agregar 1')) : [...document.querySelectorAll('.editor-unidad button')].find((x) => x.textContent.startsWith('Quitar del catálogo')))?.click(); window.armado = f }, k.accion)
        await p.evaluate(() => dispatchEvent(new StorageEvent('storage', { key: 'ap.servidor' }))) // la misma recarga que hace la app al guardar otra conexión
        await Promise.race([toque, dormir(15000).then(() => { throw new Error('la lista no se volvió a pedir') })])
        propios.push({ caso: k.caso, accion: k.accion, ms: await t })
        await o.durante?.(k, ctx)
        await pedir('asentar', { motivo: 'final', limite: o.limite })
        await o.despues?.(k, ctx)
        if (o.sinMonitor) { await dormir(1500); propios.at(-1).bien = await p.evaluate((a, x) => [...document.querySelectorAll('.item-inventario')].some((e) => e.textContent.replace('-', '').includes(x)) === (a === 'agregar'), k.accion, k.placa) }
        await freno(1)
        await p.reload({ waitUntil: o.limite ? 'domcontentloaded' : 'networkidle0' })
        await pedir('asentar', { motivo: 'reabierto', limite: o.limite })
      } catch (e) { if (m?.fuera) throw e; await pedir('incidente', { texto: e.message.slice(0, 300) }) }
      await pedir('caso-fin')
      r.control.falla = null
      for (const u of (await (await fetch(s.base + '/catalogo', { headers: h })).json()).unidades) if (u.placa !== 'TST0001') await quitar(u.placa)
    }
    await pedir('huella', { huella: huella(arbol) })
    resumen = await pedir('cerrar')
  } finally { m?.connected && m.disconnect(); await b.close().catch(() => {}); r.cerrar(); await s.cerrar() }
  return { ejecucion, carpeta, resumen, propios, casos }
}
module.exports = { ejecutar, huella, MOMENTOS }

if (require.main === module) {
  const a = process.argv.slice(2), v = (n, d) => { const i = a.indexOf('--' + n); return i < 0 ? d : a[i + 1] }
  ejecutar({ arbol: v('arbol', path.join(__dirname, '../..')), etiqueta: v('etiqueta', 'vehiculos'), agregar: +v('agregar', 4), quitar: +v('quitar', 2), hueco: +v('hueco', 0), aceptado: +v('aceptado', 0), cpu: +v('cpu', 4), carpeta: v('carpeta', path.join(__dirname, 'registros')), puerto: +v('puerto', 8830), sinMonitor: a.includes('--sin-monitor') }).then((x) => {
    if (a.includes('--tiempos')) fs.writeFileSync(v('tiempos'), JSON.stringify(x.propios))
    if (!x.resumen) { const bien = x.propios.filter((k) => k.bien).length; console.log(`sin monitor (no vale como aprobación): el ejecutor vio bien ${bien}/${x.casos.length}`); process.exit(2) }
    const r = x.resumen; console.log(`${r.resultado} ${x.ejecucion}: ${r.cuentas.aprobados}/${r.cuentas.previstos} aprobados · ${r.cuentas.fallidos} fallidos · ${r.cuentas.inconclusos} inconclusos${r.problemas.length ? ' · ' + r.problemas.join(' · ') : ''}`)
    process.exit({ APROBADO: 0, FALLIDO: 1, INCONCLUSO: 2 }[r.resultado])
  }, (e) => { console.log('INCONCLUSO: la ejecución no terminó:', e.message); process.exit(2) })
}
