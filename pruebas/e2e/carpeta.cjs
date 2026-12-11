// Carpeta compartida de punta a punta: OTRO proceso deja fotos en la carpeta como las deja Syncthing (archivo temporal que
// crece y al final se renombra, con la fecha de la cámara) y nadie toca nada más: el vehículo y sus fotos aparecen solos en la
// app ya abierta, y cada una queda lista para Marketplace. A mitad se corta el servidor de golpe y se vuelve a encender.
// Servidor, detector de vehículos y Chrome de verdad. No prueba el enlace de Syncthing entre dos equipos ni consulta al SRI.
//   node pruebas/e2e/carpeta.cjs [foto.jpg …]   (sin fotos, usa generadas). Necesita la app compilada (npm run build)
const { execFileSync } = require('child_process')
const fs = require('fs')
const path = require('path')
const { servidorLocal, navegador, fotosDistintas, SALIDA } = require('./comun.cjs')

// Lo que hace el otro equipo: en su propio proceso, por partes y con el nombre temporal de Syncthing
const OTRO_EQUIPO = `
const fs=require('fs'),path=require('path');const [origen,destino]=process.argv.slice(1);const d=fs.readFileSync(origen);
fs.mkdirSync(path.dirname(destino),{recursive:true});const t=path.join(path.dirname(destino),'.syncthing.'+path.basename(destino)+'.tmp');
const f=fs.openSync(t,'w');const n=Math.ceil(d.length/4);(async()=>{for(let i=0;i<d.length;i+=n){fs.writeSync(f,d.subarray(i,i+n));await new Promise(r=>setTimeout(r,300))}
fs.closeSync(f);const ayer=new Date(Date.now()-864e5);fs.utimesSync(t,ayer,ayer);fs.renameSync(t,destino)})()`
const llega = (origen, destino) => execFileSync(process.execPath, ['-e', OTRO_EQUIPO, origen, destino])

;(async () => {
  const s = await servidorLocal(8796, { AP_MODELO_ENCUADRE: path.resolve(__dirname, '../../servidor-local/modelos/yolox_tiny.onnx'),
    AP_ACTUALIZAR_DIARIO: '0', AP_RELLENO: '0', AP_SEGMENTACION: '0', AP_DETECTOR_PERSONAS: '0' }) // como producción: sin los modelos que borran
  const fallos = []
  const exigir = (c, m) => { console.log(c ? 'ok   ' : 'FALLA', m); if (!c) fallos.push(m) }
  const pedir = async (ruta) => (await fetch(s.base + ruta, { headers: { 'X-Clave': s.clave } }))
  const estado = async () => (await pedir('/catalogo/automatizacion')).json()
  const hasta = async (f, ms) => { const fin = Date.now() + ms; while (Date.now() < fin) { try { if (await f()) return true } catch { /* reiniciando */ } await new Promise((r) => setTimeout(r, 500)) } return false }
  const entrada = path.join(s.datos, '..', 'entrada')
  const { b, p, errores } = await navegador(s.base + '/AutoPublicador/catalogo/')
  try {
    await p.evaluate((x) => localStorage.setItem('ap.servidor', JSON.stringify(x)), { url: s.base, clave: s.clave })
    await p.reload({ waitUntil: 'networkidle0' })
    const enPantalla = () => p.evaluate(() => [...document.querySelectorAll('.item-resumen')].filter((x) => /TST-?1111/.test(x.textContent)).length)
    exigir(await enPantalla() === 0, 'al empezar el vehículo no existe')
    const dadas = process.argv.slice(2)
    const fotos = dadas.length ? dadas : await fotosDistintas(p, 4)
    const carpeta = path.join(entrada, 'TST-1111 prueba')
    const inicio = Date.now()
    const mitad = Math.ceil(fotos.length / 2)
    fotos.slice(0, mitad).forEach((f, i) => llega(f, path.join(carpeta, `IMG_${i}.jpg`)))
    exigir(await p.waitForFunction(() => [...document.querySelectorAll('.item-resumen')].some((x) => /TST-?1111/.test(x.textContent)), { timeout: 90000 }).then(() => true, () => false),
      `el vehículo aparece solo en la app abierta (${Math.round((Date.now() - inicio) / 1000)} s)`)

    fotos.slice(mitad).forEach((f, i) => llega(f, path.join(carpeta, `IMG_${mitad + i}.jpg`)))
    await s.cortar()
    exigir(true, 'el servidor se corta de golpe con fotos por recibir y vuelve a encenderse')
    llega(fotos[0], path.join(carpeta, 'copia de la primera.jpg'))
    llega(fotos[0], path.join(entrada, 'sin placa', 'a.jpg'))
    llega(fotos[0], path.join(carpeta, 'IMG_9.HEIC'))
    const unidades = async () => (await (await pedir('/fotos/TST1111')).json())
    const listas = await hasta(async () => { const f = await unidades(); return f.length === fotos.length && f.every((x) => x.procesada?.estado === 'lista') }, 60000 + fotos.length * 30000)
    const f = await unidades()
    exigir(listas, `las ${fotos.length} fotos quedan listas para Marketplace sin tocar nada (${f.length} en el vehículo, ${Math.round((Date.now() - inicio) / 1000)} s en total)`)
    await hasta(async () => { const e = await estado(); return e.entrada.problemas.length >= 2 && e.entrada.cuentas.repetida }, 60000)
    const e = await estado()
    exigir(e.entrada.cuentas.recibida === fotos.length && e.entrada.cuentas.repetida === 1, `nada duplicado tras el corte; la copia se reconoce (${JSON.stringify(e.entrada.cuentas)})`)
    exigir(JSON.stringify(e.entrada.problemas.map((x) => x.estado).sort()) === '["formato","sin-placa"]', 'la carpeta sin placa y el HEIC quedan anotados con su motivo')
    exigir(Object.values(e.tareas).every((t) => t.estado === 'activa') && e.procesamiento.estado === 'alDia', `tareas activas y fotos al día (${e.procesamiento.texto})`)
    const zip = await pedir('/fotos/TST1111/marketplace.zip')
    exigir(zip.status === 200 && zip.headers.get('x-fotos-listas') === String(fotos.length) && zip.headers.get('x-fotos-pendientes') === '0', 'el ZIP para Marketplace las trae todas')
    exigir(fs.readdirSync(carpeta).length === fotos.length + 2, 'la carpeta compartida queda como estaba: nada se borró ni se cambió')

    await p.reload({ waitUntil: 'networkidle0' })
    await p.evaluate(() => [...document.querySelectorAll('.item-resumen')].find((x) => /TST-?1111/.test(x.textContent)).click())
    exigir(await p.waitForFunction((n) => document.querySelectorAll('.marca-marketplace.lista').length === n, { timeout: 20000 }, fotos.length).then(() => true, () => false), 'la app muestra cada foto como lista')
    await p.evaluate(() => { const d = document.querySelector('details.automatizacion'); if (d) d.open = true })
    exigir(await p.waitForFunction(() => /activa · revisada/.test(document.querySelector('details.automatizacion')?.textContent ?? ''), { timeout: 10000 }).then(() => true, () => false), '«Fotos automáticas» dice la verdad: carpeta activa')
    exigir(await p.evaluate(() => Math.max(document.documentElement.scrollWidth, innerWidth) <= 391), 'sin desborde a 390 px')
    await p.screenshot({ path: path.join(SALIDA, 'carpeta.png'), fullPage: true })
    exigir(!errores.length, `sin errores en la página ${errores.slice(0, 2)}`)
  } catch (ex) { exigir(false, String(ex.stack ?? ex)) } finally { await b.close(); await s.cerrar() }
  console.log(fallos.length ? `\n✖ ${fallos.length} fallaron` : '\n✔ Carpeta compartida: todo bien')
  process.exit(fallos.length ? 1 : 0)
})()
