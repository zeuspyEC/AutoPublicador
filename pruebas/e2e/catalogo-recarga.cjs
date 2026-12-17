// Agregar y quitar vehículos en el instante en que la app vuelve a dibujar la lista (al llegar la del servidor, o la copia del
// teléfono si el servidor tarda): la pantalla queda igual que el servidor. Servidor y Chrome de verdad (RC-20).
//   node pruebas/e2e/catalogo-recarga.cjs      Necesita la app compilada (npm run build)
// CPU (freno del procesador, 4 = celular modesto) y VUELTAS (repeticiones por momento) se pueden cambiar como variables de entorno.
const fs = require('fs')
const os = require('os')
const path = require('path')
const { servidorLocal, navegador, comprobar } = require('./comun.cjs')
const CPU = Number(process.env.CPU ?? 4), VUELTAS = Number(process.env.VUELTAS ?? 1)
// ms respecto al momento en que llega la lista. «hueco»: el toque cae justo cuando la app ya leyó su cola de cambios y aún no dibujó
// la lista; ahí el defecto no depende de la suerte: la app sin la corrección falla siempre (con los demás momentos, 1 de cada 70 a 1 de 8)
const MOMENTOS = ['hueco', 'hueco', 'hueco', -100, -40, -15, -5, 0, 2, 5, 8, 12, 16, 24, 40, 100]
const dormir = (ms) => new Promise((r) => setTimeout(r, ms))

;(async () => {
  const s = await servidorLocal(8794, { AP_ACTUALIZAR_DIARIO: '0' })
  const h = { 'X-Clave': s.clave, 'Content-Type': 'application/json', Origin: s.base }
  const { exigir, fallar, terminar } = comprobar('catalogo-recarga', 19)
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
    // ── El PDF cuando la vista previa se vuelve a armar mientras sus hojas se dibujan (RC-23) ── Una hoja desmontada a mitad del
    // dibujo se medía en 0 × 0: sus enlaces daban NaN, se guardaba así en el teléfono y TODO PDF posterior fallaba con
    // «Invalid argument passed to jsPDF.scale» (captura del dueño, 2026-12-16). Y un teléfono que ya guardó hojas dañadas sana solo.
    await freno(1)
    for (const [n, [foto, modelo]] of [[1, 'Sail'], [4, 'Rio'], [6, 'Yaris']].entries()) {
      const placa = `DEM0${n + 1}0${n + 1}`
      await fetch(`${s.base}/catalogo/${placa}`, { method: 'PUT', headers: h, body: JSON.stringify({ placa, precio: 9000 + n * 1000, agregado: '2026-12-16', manual: { marca: 'Prueba', modelo, anio: '2018' } }) })
      for (const k of [foto, foto + 1]) await fetch(`${s.base}/fotos/${placa}`, { method: 'POST', headers: { 'X-Clave': s.clave, 'Content-Type': 'image/jpeg' }, body: fs.readFileSync(path.join(__dirname, `fotos/prueba-${k}.jpg`)) })
    }
    const descargas = fs.mkdtempSync(path.join(os.tmpdir(), 'ap-pdf-'))
    await cdp.send('Browser.setDownloadBehavior', { behavior: 'allow', downloadPath: descargas })
    const elegir = (t) => p.evaluate((t) => [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === t && /en el PDF/.test(x.parentElement.textContent)).click(), t)
    const conHojas = async () => { await elegir('Todos'); await p.waitForFunction(() => document.querySelectorAll('.vista-hojas .hoja').length >= 5, { timeout: 30000 }) }
    const abrirConFotos = async () => { await p.reload({ waitUntil: 'networkidle0' }); await p.waitForFunction(() => document.querySelectorAll('.item-inventario').length >= 4, { timeout: 60000 }) }
    // Hojas guardadas en el navegador (IndexedDB ap.pdf) y cuántas con medidas que no son número
    const guardadas = () => p.evaluate(() => new Promise((ok) => {
      const r = indexedDB.open('ap.pdf', 1)
      r.onupgradeneeded = () => r.result.createObjectStore('hojas', { keyPath: 'k' }).createIndex('usado', 'usado')
      r.onsuccess = () => {
        const t = r.result.transaction('hojas').objectStore('hojas').getAll()
        t.onsuccess = () => { r.result.close(); ok({ total: t.result.length, malas: t.result.filter(({ d }) => [...d.enlaces, ...d.fotos].some((e) => ![e.x, e.y, e.w, e.h].every(Number.isFinite))).length }) }
      }
    }))
    // «Descargar PDF» con el botón real: aviso en pantalla y si el archivo es de verdad un PDF (la carpeta se vacía antes:
    // Chrome sobrescribe un archivo con el mismo nombre)
    const descargar = async () => {
      for (const f of fs.readdirSync(descargas)) fs.rmSync(path.join(descargas, f), { force: true })
      await p.evaluate(() => { for (const e of document.querySelectorAll('.exportar .aviso')) e.textContent = ''; [...document.querySelectorAll('button')].find((x) => x.textContent.trim() === 'Descargar PDF').click() })
      await p.waitForFunction(() => /PDF descargado|No se pudo crear/.test(document.querySelector('.exportar')?.textContent), { timeout: 90000, polling: 250 })
      let pdf = []
      for (let t = 0; t < 20 && !pdf.length; t++) { await dormir(250); pdf = fs.readdirSync(descargas).filter((f) => f.endsWith('.pdf')) }
      const aviso = await p.evaluate(() => [...document.querySelectorAll('.exportar .aviso')].map((e) => e.textContent).join(' | '))
      return { aviso, bien: /PDF descargado/.test(aviso) && pdf.length === 1 && fs.readFileSync(path.join(descargas, pdf[0])).subarray(0, 5).toString() === '%PDF-' }
    }
    for (const espera of [1500, 2500, 3500]) { // ms entre «Todos» y «Ninguno»: con la 0.38 sin corregir, 1500 y 3000 fallaban siempre
      await abrirConFotos()
      await conHojas(); await dormir(espera); await elegir('Ninguno')
      await dormir(15000) // la cola termina con las hojas que quedaron fuera de la pantalla
      const g = await guardadas()
      exigir(g.malas === 0, `PDF, vista previa desmontada a los ${espera} ms: ninguna hoja guardada con medidas inválidas (${g.malas} de ${g.total})`)
      await conHojas(); await dormir(8000)
      const r = await descargar()
      exigir(r.bien, `PDF, vista previa desmontada a los ${espera} ms: después el PDF sale y es un PDF (${r.aviso})`)
    }
    // Un teléfono con hojas dañadas guardadas por la versión anterior: se dañan a propósito todas las guardadas
    const danadas = await p.evaluate(() => new Promise((ok) => {
      const r = indexedDB.open('ap.pdf', 1)
      r.onsuccess = () => {
        const st = r.result.transaction('hojas', 'readwrite').objectStore('hojas'), q = st.getAll()
        q.onsuccess = () => { for (const x of q.result) { x.d.enlaces = [{ url: 'https://wa.me/', x: NaN, y: NaN, w: NaN, h: NaN }, ...x.d.enlaces]; st.put(x) }; st.transaction.oncomplete = () => { r.result.close(); ok(q.result.length) } }
      }
    }))
    await abrirConFotos() // memoria vacía: lo guardado viene del navegador
    await conHojas(); await dormir(8000)
    const r = await descargar()
    const g = await guardadas()
    const enVista = await p.$$eval('.vista-hojas .hoja', (x) => x.length)
    exigir(danadas > 0 && r.bien, `PDF con ${danadas} hojas dañadas guardadas: sale igual (${r.aviso})`)
    // Las de la vista previa se descartaron y se guardaron sanas; las de otras vueltas (otro contenido) no se usan y, si algún
    // día se pidieran, se descartan al leerlas
    exigir(enVista > 0 && danadas - g.malas >= enVista, `PDF: las ${enVista} hojas de la vista previa se volvieron a dibujar sanas (${danadas - g.malas} reemplazadas; ${g.malas} de otras vueltas sin usar)`)
    fs.rmSync(descargas, { recursive: true, force: true })
    exigir(!errores.length, `sin errores en la página ${errores.slice(0, 2)}`)
  } catch (ex) { fallar(ex) } finally { await b.close(); await s.cerrar() }
  terminar()
})()
