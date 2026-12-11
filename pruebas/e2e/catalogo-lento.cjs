// El servidor acepta la conexión pero tarda en contestar: el catálogo se ve enseguida con la copia del teléfono, y lo que se
// cambia mientras tanto no lo deshace la respuesta vieja que llega después. Servidor y Chrome de verdad (RC-18).
//   node pruebas/e2e/catalogo-lento.cjs      Necesita la app compilada (npm run build)
const { servidorLocal, navegador } = require('./comun.cjs')
const DEMORA = 12000
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))

;(async () => {
  const s = await servidorLocal(8793, { AP_ACTUALIZAR_DIARIO: '0' })
  const h = { 'X-Clave': s.clave, 'Content-Type': 'application/json', Origin: s.base }
  const fallos = []
  const exigir = (c, m) => { console.log(c ? 'ok   ' : 'FALLA', m); if (!c) fallos.push(m) }
  const { b, p, errores } = await navegador(s.base + '/AutoPublicador/catalogo/')
  const precioServidor = async (placa) => (await (await fetch(`${s.base}/catalogo`, { headers: h })).json()).unidades.find((u) => u.placa === placa)?.precio
  const poner = (placa, precio) => fetch(`${s.base}/catalogo/${placa}`, { method: 'PUT', headers: h, body: JSON.stringify({ placa, precio, agregado: '2026-12-10' }) })
  const enPantalla = (placa) => p.evaluate((x) => [...document.querySelectorAll('.item-inventario')].find((e) => e.textContent.replace('-', '').includes(x))?.querySelector('.item-precio').textContent.replace(/\D/g, ''), placa)
  try {
    await poner('TST0001', 3990); await poner('TST0002', 5990)
    // La lista completa se pide al servidor en el momento y se entrega tarde: lo que llega es lo que había al pedirla
    await p.evaluateOnNewDocument(() => {
      const real = window.fetch
      window.fetch = async (u, i) => {
        const r = await real(u, i)
        const demora = Number(localStorage.getItem('demora') ?? 0)
        if (demora && new URL(String(u), location.href).pathname === '/catalogo' && !i?.method) { const t = await r.text(); await new Promise((f) => setTimeout(f, demora)); window.entregada = performance.now(); return new Response(t, { status: r.status, headers: r.headers }) }
        return r
      }
    })
    await p.evaluate((x) => localStorage.setItem('ap.servidor', JSON.stringify(x)), { url: s.base, clave: s.clave })
    await p.reload({ waitUntil: 'networkidle0' })
    await p.waitForSelector('.item-inventario')
    await p.evaluate((d) => localStorage.setItem('demora', String(d)), DEMORA)

    await poner('TST0002', 6100) // otro teléfono lo cambió mientras esta app estaba cerrada
    await p.reload({ waitUntil: 'domcontentloaded' })
    await p.waitForSelector('.item-inventario', { timeout: DEMORA + 15000 })
    const visto = await p.evaluate(() => ({ ms: Math.round(performance.now()), entregada: window.entregada ?? null }))
    exigir(visto.entregada === null && visto.ms < 6000, `la lista se ve con la copia del teléfono sin esperar al servidor (${visto.ms} ms; la respuesta tarda ${DEMORA})`)

    const abrir = (x) => p.evaluate((y) => [...document.querySelectorAll('.item-resumen')].find((e) => e.textContent.replace('-', '').includes(y)).click(), x)
    const escribir = async (precio) => { const c = await p.waitForSelector('input[aria-label="Precio"]'); await c.click({ clickCount: 3 }); await c.type(String(precio)) }
    await abrir('TST0001'); await escribir(4250)
    for (let n = 0; n < 50 && await precioServidor('TST0001') !== 4250; n++) await dormir(100)
    exigir(await precioServidor('TST0001') === 4250 && await p.evaluate(() => window.entregada === undefined), 'el cambio hecho durante la espera llega al servidor antes que la respuesta vieja')
    await abrir('TST0001') // cerrado: se mira el precio de la lista

    await p.waitForFunction(() => window.entregada, { timeout: DEMORA + 15000, polling: 20 })
    await dormir(2500)
    exigir(await enPantalla('TST0001') === '4250', `la respuesta vieja no deshace el cambio (se ve ${await enPantalla('TST0001')})`)
    exigir(await enPantalla('TST0002') === '6100', `y lo que cambió otro teléfono sí se pone al día (se ve ${await enPantalla('TST0002')})`)
    exigir(await precioServidor('TST0001') === 4250, 'en el servidor tampoco se revirtió')

    // Escribiendo justo cuando llega la respuesta: la última tecla manda
    await p.reload({ waitUntil: 'domcontentloaded' })
    await p.waitForSelector('.item-inventario', { timeout: DEMORA + 15000 })
    await abrir('TST0001')
    await p.waitForFunction((d) => performance.now() > d - 700, { timeout: DEMORA * 2, polling: 20 }, DEMORA)
    const c = await p.waitForSelector('input[aria-label="Precio"]')
    await c.click({ clickCount: 3 })
    for (let n = 0; n < 60 && !(await p.evaluate(() => window.entregada)); n++) { await c.click({ clickCount: 3 }); await c.type(String(4300 + n), { delay: 10 }) }
    const ultimo = await c.evaluate((x) => x.value)
    for (let n = 0; n < 50 && String(await precioServidor('TST0001')) !== ultimo; n++) await dormir(100)
    await dormir(1500)
    await abrir('TST0001')
    exigir(String(await precioServidor('TST0001')) === ultimo && await enPantalla('TST0001') === ultimo, `lo que se escribía al llegar la respuesta queda (${ultimo}; servidor ${await precioServidor('TST0001')}, pantalla ${await enPantalla('TST0001')})`)
    exigir(!errores.length, `sin errores en la página ${errores.slice(0, 2)}`)
  } catch (ex) { exigir(false, String(ex.stack ?? ex)) } finally { await b.close(); await s.cerrar() }
  console.log(fallos.length ? `\n✖ ${fallos.length} fallaron` : '\n✔ Servidor que tarda en contestar: todo bien')
  process.exit(fallos.length ? 1 : 0)
})()
