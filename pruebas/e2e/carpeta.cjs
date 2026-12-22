// Carpeta compartida de punta a punta: OTRO proceso deja fotos en la carpeta como las deja Syncthing (archivo temporal que
// crece y al final se renombra, con la fecha de la cámara) y nadie toca nada más: el vehículo y sus fotos aparecen solos en la
// app ya abierta, y cada una queda lista para Marketplace. A mitad se corta el servidor de golpe y se vuelve a encender.
// Servidor, detector de vehículos y Chrome de verdad. No prueba el enlace de Syncthing entre dos equipos ni consulta al SRI.
// v0.44: una carpeta SIN placa en el nombre («Toyota Corolla 8500»): el lector de placas real la encuentra en 2 de sus fotos
// (placas dibujadas con el formato de Ecuador: nada del inventario real en el repositorio) y el precio sale del nombre.
//   node pruebas/e2e/carpeta.cjs [foto.jpg …]   (sin fotos, usa generadas). Necesita la app compilada (npm run build)
const { execFileSync } = require('child_process')
const fs = require('fs')
const path = require('path')
const { servidorLocal, navegador, fotosDistintas, SALIDA, comprobar, todas } = require('./comun.cjs')

// Lo que hace el otro equipo: en su propio proceso, por partes y con el nombre temporal de Syncthing
const OTRO_EQUIPO = `
const fs=require('fs'),path=require('path');const [origen,destino]=process.argv.slice(1);const d=fs.readFileSync(origen);
fs.mkdirSync(path.dirname(destino),{recursive:true});const t=path.join(path.dirname(destino),'.syncthing.'+path.basename(destino)+'.tmp');
const f=fs.openSync(t,'w');const n=Math.ceil(d.length/4);(async()=>{for(let i=0;i<d.length;i+=n){fs.writeSync(f,d.subarray(i,i+n));await new Promise(r=>setTimeout(r,300))}
fs.closeSync(f);const ayer=new Date(Date.now()-864e5);fs.utimesSync(t,ayer,ayer);fs.renameSync(t,destino)})()`
const llega = (origen, destino) => execFileSync(process.execPath, ['-e', OTRO_EQUIPO, origen, destino])

/** Foto de un «carro» con su placa dibujada como las de Ecuador (franja azul con ECUADOR y la placa en negro). */
async function fotoConPlaca(p, placa, escala) {
  const b64 = await p.evaluate((placa, e) => {
    const g = document.createElement('canvas'); g.width = 1600; g.height = 1200
    const c = g.getContext('2d')
    c.fillStyle = 'rgb(90,140,200)'; c.fillRect(0, 0, 1600, 1200)
    c.fillStyle = 'rgb(150,20,20)'; c.beginPath(); c.roundRect(300, 350, 1000, 600, 60); c.fill()
    c.fillStyle = 'rgb(40,60,80)'; c.fillRect(420, 420, 760, 220)
    const w = 330 * e, h = 110 * e, x = 800 - w / 2, y = 780
    c.fillStyle = 'white'; c.fillRect(x, y, w, h); c.strokeStyle = 'black'; c.lineWidth = 4; c.strokeRect(x, y, w, h)
    c.fillStyle = 'rgb(30,60,160)'; c.fillRect(x, y, w, h * 0.25)
    c.textAlign = 'center'; c.textBaseline = 'middle'
    c.fillStyle = 'white'; c.font = `bold ${Math.round(h * 0.18)}px Arial`; c.fillText('ECUADOR', x + w / 2, y + h * 0.125)
    c.fillStyle = 'black'; c.font = `bold ${Math.round(h * 0.6)}px Arial`; c.fillText(placa, x + w / 2, y + h * 0.63)
    return g.toDataURL('image/jpeg', 0.9).split(',')[1]
  }, placa, escala)
  const f = path.join(fs.mkdtempSync(path.join(SALIDA, 'placa-')), `${placa}-${escala}.jpg`)
  fs.writeFileSync(f, Buffer.from(b64, 'base64'))
  return f
}

;(async () => {
  const s = await servidorLocal(8796, { AP_MODELO_ENCUADRE: path.resolve(__dirname, '../../servidor-local/modelos/yolox_tiny.onnx'),
    AP_ACTUALIZAR_DIARIO: '0', AP_RELLENO: '0', AP_SEGMENTACION: '0', AP_DETECTOR_PERSONAS: '0', // como producción: sin los modelos que borran
    AP_MODELOS_PLACAS: path.resolve(__dirname, '../../servidor-local/modelos') }) // con el lector de placas, como en el S7
  const { exigir, fallar, terminar } = comprobar('carpeta', 17)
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
    const unidades = async (placa = 'TST1111') => (await (await pedir(`/fotos/${placa}`)).json())
    const listas = await hasta(async () => { const f = await unidades(); return f.length === fotos.length && f.every((x) => x.procesada?.estado === 'lista') }, 60000 + fotos.length * 30000)
    const f = await unidades()
    exigir(listas, `las ${fotos.length} fotos quedan listas para Marketplace sin tocar nada (${f.length} en el vehículo, ${Math.round((Date.now() - inicio) / 1000)} s en total)`)
    await hasta(async () => { const e = await estado(); return e.entrada.problemas.length >= 2 && e.entrada.cuentas.repetida }, 60000)
    const e = await estado()
    exigir(e.entrada.cuentas.recibida === fotos.length && e.entrada.cuentas.repetida === 1, `nada duplicado tras el corte; la copia se reconoce (${JSON.stringify(e.entrada.cuentas)})`)
    exigir(JSON.stringify(e.entrada.problemas.map((x) => x.estado).sort()) === '["buscando","formato"]', 'la carpeta sin placa (se busca en sus fotos) y el HEIC quedan anotados con su motivo')
    exigir(todas(Object.values(e.tareas), (t) => t.estado === 'activa') && e.procesamiento.estado === 'alDia', `tareas activas y fotos al día (${e.procesamiento.texto})`)
    const zip = await pedir('/fotos/TST1111/marketplace.zip')
    exigir(zip.status === 200 && zip.headers.get('x-fotos-listas') === String(fotos.length) && zip.headers.get('x-fotos-pendientes') === '0', 'el ZIP para Marketplace las trae todas')
    exigir(fs.readdirSync(carpeta).length === fotos.length + 2, 'la carpeta compartida queda como estaba: nada se borró ni se cambió')

    // Carpeta sin placa en el nombre: la placa se lee en sus fotos (2 de 3) y el precio sale del nombre
    const corolla = path.join(entrada, 'Toyota Corolla 8500')
    llega(await fotoConPlaca(p, 'TST-2222', 1), path.join(corolla, 'IMG_1.jpg'))
    llega(fotos[1], path.join(corolla, 'IMG_2.jpg'))
    llega(await fotoConPlaca(p, 'TST-2222', 0.8), path.join(corolla, 'IMG_3.jpg'))
    const nueva = await hasta(async () => (await unidades('TST2222')).length === 3, 120000)
    const u2 = (await (await pedir('/catalogo')).json()).unidades.find((u) => u.placa === 'TST2222')
    exigir(nueva && u2?.precio === 8500, `«Toyota Corolla 8500»: la placa TST2222 se leyó en sus fotos, entran las 3 y el precio $8.500 (${JSON.stringify({ fotos: nueva, precio: u2?.precio })})`)
    const e2 = await estado()
    exigir(!e2.entrada.problemas.some((x) => x.ruta.startsWith('Toyota Corolla')), 'esa carpeta ya no figura como pendiente')

    await p.reload({ waitUntil: 'networkidle0' })
    const detenidas = await p.waitForSelector('.carpetas-detenidas', { timeout: 15000 }).then((x) => x.evaluate((n) => n.textContent), () => '')
    exigir(/sin placa/.test(detenidas) && !/Corolla|TST/.test(detenidas), `la carpeta que no entró se avisa a la vista, con el motivo, y solo esa (${detenidas.slice(0, 160)})`)
    const precios = await p.evaluate(() => Object.fromEntries([...document.querySelectorAll('.item-resumen')].map((x) => [x.querySelector('.chapa')?.textContent ?? '', x.querySelector('.item-precio')?.textContent ?? ''])))
    exigir(/Precio pendiente/.test(Object.entries(precios).find(([k]) => /TST-?1111/.test(k))?.[1] ?? '') && /8\.500/.test(Object.entries(precios).find(([k]) => /TST-?2222/.test(k))?.[1] ?? ''),
      `sin precio en el nombre: «Precio pendiente», nunca «$0» (${JSON.stringify(precios)})`)
    await p.evaluate(() => [...document.querySelectorAll('.item-resumen')].find((x) => /TST-?1111/.test(x.textContent)).click())
    exigir(await p.waitForFunction((n) => document.querySelectorAll('.marca-marketplace.lista').length === n, { timeout: 20000 }, fotos.length).then(() => true, () => false), 'la app muestra cada foto como lista')
    await p.evaluate(() => { const d = document.querySelector('details.automatizacion'); if (d) d.open = true })
    exigir(await p.waitForFunction(() => /activa · revisada/.test(document.querySelector('details.automatizacion')?.textContent ?? ''), { timeout: 10000 }).then(() => true, () => false), '«Fotos automáticas» dice la verdad: carpeta activa')
    exigir(await p.evaluate(() => Math.max(document.documentElement.scrollWidth, innerWidth) <= 391), 'sin desborde a 390 px')
    await p.screenshot({ path: path.join(SALIDA, 'carpeta.png'), fullPage: true })
    exigir(!errores.length, `sin errores en la página ${errores.slice(0, 2)}`)
  } catch (ex) { fallar(ex) } finally { await b.close(); await s.cerrar() }
  terminar()
})()
