// Agregar y quitar vehículos en el instante en que la app vuelve a dibujar la lista (al llegar la del servidor, o la copia del
// teléfono si el servidor tarda): la pantalla queda igual que el servidor. Servidor y Chrome de verdad (RC-20).
//   node pruebas/e2e/catalogo-recarga.cjs      Necesita la app compilada (npm run build)
// CPU (freno del procesador, 4 = celular modesto) y VUELTAS (repeticiones por momento) se pueden cambiar como variables de entorno.
const { servidorLocal, navegador, comprobar } = require('./comun.cjs')
const CPU = Number(process.env.CPU ?? 4), VUELTAS = Number(process.env.VUELTAS ?? 1)
// ms respecto al momento en que llega la lista. «hueco»: el toque cae justo cuando la app ya leyó su cola de cambios y aún no dibujó
// la lista; ahí el defecto no depende de la suerte: la app sin la corrección falla siempre (con los demás momentos, 1 de cada 70 a 1 de 8)
const MOMENTOS = ['hueco', 'hueco', 'hueco', -100, -40, -15, -5, 0, 2, 5, 8, 12, 16, 24, 40, 100]
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))

;(async () => {
  const s = await servidorLocal(8794, { AP_ACTUALIZAR_DIARIO: '0' })
  const h = { 'X-Clave': s.clave, 'Content-Type': 'application/json', Origin: s.base }
  const { exigir, fallar, terminar } = comprobar('catalogo-recarga', 11)
  const { b, p, errores } = await navegador(s.base + '/AutoPublicador/catalogo/')
  const enServidor = async () => (await (await fetch(`${s.base}/catalogo`, { headers: h })).json()).unidades.map((u) => u.placa).sort()
  const enPantalla = () => p.evaluate(() => [...document.querySelectorAll('.item-inventario')].map((e) => e.textContent.match(/TS[A-Z]-?\d{4}/)[0].replace('-', '')).sort())
  const poner = (placa) => fetch(`${s.base}/catalogo/${placa}`, { method: 'PUT', headers: h, body: JSON.stringify({ placa, precio: 5000, agregado: '2026-12-10' }) })
  const iguales = (x, y) => JSON.stringify(x) === JSON.stringify(y)
  let numero = 1000
  try {
    await poner('TST0001')
    // La respuesta se pide al servidor en el momento y se entrega «demora» ms después. Los datos oficiales no se consultan (placas inventadas)
    await p.evaluateOnNewDocument(() => {
      const real = window.fetch
      const leer = IDBObjectStore.prototype.getAll
      IDBObjectStore.prototype.getAll = function (...a) {
        const q = leer.apply(this, a)
        if (window.enHueco && this.name === 'cola') { const f = window.enHueco; window.enHueco = null; q.addEventListener('success', f) }
        return q
      }
      window.fetch = async (u, i) => {
        const ruta = new URL(String(u), location.href).pathname
        if (/^\/(consulta|amt)\//.test(ruta)) return new Response('{"error":"placa de prueba"}', { status: 404, headers: { 'Content-Type': 'application/json' } })
        const r = await real(u, i)
        if (!window.demora || ruta !== '/catalogo' || i?.method) return r
        const t = await r.text(), espera = window.demora
        window.demora = 0
        if (window.alLlegar && window.momento !== 'hueco') setTimeout(window.alLlegar, espera + window.momento)
        await new Promise((f) => setTimeout(f, espera))
        if (window.alLlegar && window.momento === 'hueco') window.enHueco = window.alLlegar
        return new Response(t, { status: r.status, headers: r.headers })
      }
      window.tocar = (accion) => () => {
        window.confirm = () => true
        const x = accion === 'agregar' ? [...document.querySelectorAll('button')].find((e) => e.textContent.startsWith('Agregar 1'))
          : [...document.querySelectorAll('.editor-unidad button')].find((e) => e.textContent.startsWith('Quitar del catálogo'))
        window.tocado = !!x && !x.disabled
        x?.click()
      }
    })
    await p.evaluate((x) => localStorage.setItem('ap.servidor', JSON.stringify(x)), { url: s.base, clave: s.clave })
    const cdp = await p.createCDPSession()
    const freno = (rate) => cdp.send('Emulation.setCPUThrottlingRate', { rate })
    const preparar = async (accion, placa) => {
      await freno(1)
      if (accion === 'quitar') await poner(placa)
      await p.reload({ waitUntil: 'networkidle0' })
      await p.waitForSelector('.item-inventario')
      if (accion === 'agregar') await p.type('#lista-placas', `${placa} -> 5000`)
      else {
        await p.evaluate((x) => [...document.querySelectorAll('.item-resumen')].find((e) => e.textContent.replace('-', '').includes(x)).click(), placa)
        await p.waitForSelector('.editor-unidad')
      }
      await freno(CPU)
    }
    const limpiar = async () => { for (const x of await enServidor()) if (x !== 'TST0001') await fetch(`${s.base}/catalogo/${x}`, { method: 'DELETE', headers: h }) }

    for (const accion of ['agregar', 'quitar']) {
      // Uso normal: sin ninguna recarga de por medio, el cambio se ve enseguida
      const tiempos = []
      for (let n = 0; n < 5; n++) {
        const placa = `TSN${numero++}`
        await preparar(accion, placa)
        tiempos.push(await p.evaluate(async (a, x) => {
          const esta = () => [...document.querySelectorAll('.item-inventario')].some((e) => e.textContent.replace('-', '').includes(x))
          const t = performance.now()
          window.tocar(a)()
          while (esta() !== (a === 'agregar') && performance.now() - t < 8000) await new Promise((f) => requestAnimationFrame(f))
          return Math.round(performance.now() - t)
        }, accion, placa))
        await dormir(700)
        await limpiar()
      }
      exigir(Math.max(...tiempos) < 1000, `${accion}, uso normal: se ve enseguida (${tiempos.join(', ')} ms, procesador frenado ${CPU}×)`)

      for (const [caso, demora, desde] of [['al llegar la lista del servidor', 300, 0], ['al mostrarse la copia del teléfono (servidor lento)', 4500, 2500]]) {
        const malas = []
        let total = 0, sinTocar = 0, volvieron = 0
        for (const momento of MOMENTOS) for (let v = 0; v < VUELTAS; v++) {
          const placa = `TS${accion === 'agregar' ? 'A' : 'Q'}${numero++}`
          await preparar(accion, placa)
          // La misma recarga que hace la app cuando el servidor le dice que cambió todo o se guarda otra conexión
          await p.evaluate((d, desde, m, a) => {
            window.demora = d; window.momento = m; window.tocado = undefined
            window.alLlegar = desde ? null : window.tocar(a)
            if (desde) setTimeout(m === 'hueco' ? () => { window.enHueco = window.tocar(a) } : window.tocar(a), desde + (m === 'hueco' ? -200 : m))
            dispatchEvent(new StorageEvent('storage', { key: 'ap.servidor' }))
          }, demora, desde, momento, accion)
          await p.waitForFunction(() => window.tocado !== undefined, { timeout: 15000, polling: 20 })
          await dormir(700)
          const durante = await enPantalla() // en el caso lento, la respuesta del servidor todavía no llegó
          if (durante.includes(placa) !== (accion === 'agregar')) malas.push(`${momento}: en pantalla ${durante}`)
          await dormir(desde ? 2300 : 800)
          const [pantalla, servidor] = [await enPantalla(), await enServidor()]
          total++
          if (!await p.evaluate(() => window.tocado)) sinTocar++
          if (!iguales(pantalla, servidor)) malas.push(`${momento}: pantalla ${pantalla} · servidor ${servidor}`)
          if (servidor.includes(placa) !== (accion === 'agregar')) malas.push(`${momento}: el servidor quedó con ${servidor}`)
          // Al volver a abrir sigue igual: ni se pierde lo agregado ni vuelve lo quitado
          await freno(1)
          await p.reload({ waitUntil: 'networkidle0' })
          if (!iguales(await enPantalla(), servidor)) volvieron++
          await limpiar()
        }
        exigir(!malas.length && !sinTocar, `${accion} ${caso}: ${total} veces en ${new Set(MOMENTOS).size} momentos, pantalla igual que el servidor${sinTocar ? ` (${sinTocar} sin tocar)` : ''}${malas.length ? ` (${malas.length} mal: ${malas.slice(0, 4).join(' | ')})` : ''}`)
        exigir(!volvieron, `${accion} ${caso}: al volver a abrir queda igual${volvieron ? ` (${volvieron} distintas)` : ''}`)
      }
    }
    exigir(!errores.length, `sin errores en la página ${errores.slice(0, 2)}`)
  } catch (ex) { fallar(ex) } finally { await b.close(); await s.cerrar() }
  terminar()
})()
