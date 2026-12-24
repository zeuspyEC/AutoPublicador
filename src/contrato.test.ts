// Prueba de CONTRATO: la app (src), el servidor del teléfono (servidor-local/servidor.py), la puerta de Cloudflare
// (servidor/src) y las pruebas (pruebas/e2e) deben decir lo mismo que src/contrato.json. Si alguien cambia una pieza y no
// las otras (una cabecera nueva, otra versión de la base del teléfono, una ruta que la puerta no deja pasar), esta prueba
// falla ANTES de subir y de publicar, con el arreglo en el mensaje.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import contrato from './contrato.json'
import { RUTAS_APP } from '../servidor/src/puerta.js'

const RAIZ = join(__dirname, '..')
const leer = (ruta: string) => readFileSync(join(RAIZ, ruta), 'utf8')
const archivos = (carpeta: string, ext: RegExp): string[] =>
  readdirSync(join(RAIZ, carpeta)).flatMap((n) => {
    const r = join(carpeta, n)
    if (statSync(join(RAIZ, r)).isDirectory()) return n === 'node_modules' || n === 'salida' ? [] : archivos(r, ext)
    return ext.test(n) ? [r] : []
  })
const codigoApp = archivos('src', /\.(ts|tsx)$/).filter((r) => !/\.test\.tsx?$/.test(r))
const servidorPy = leer('servidor-local/servidor.py')
const workerIndex = leer('servidor/src/index.js')
const conjunto = (l: string[]) => [...new Set(l)].sort()

describe('flujos de GitHub', () => {
  // «pip install --only-binary=:all: -r …» sin comillas no es YAML: GitHub rechaza el archivo entero y no corre NADA (RC-12)
  it('ningún valor sin comillas lleva «: » (el flujo dejaría de existir para GitHub)', () => {
    const flujos = readdirSync(join(RAIZ, '.github/workflows')).filter((n) => /\.ya?ml$/.test(n))
    expect(flujos.length).toBeGreaterThan(0)
    const malas = flujos.flatMap((n) => leer(`.github/workflows/${n}`).split(/\r?\n/).flatMap((l, i) => {
      const valor = l.match(/^\s*(?:- )?[\w-]+: +([^'"|>&*#{[\s].*)$/)?.[1].replace(/\s#.*$/, '')
      return valor && /:(\s|$)/.test(valor) ? [`${n}:${i + 1} ${l.trim()}`] : []
    }))
    expect(malas, 'Pon el valor entre comillas').toEqual([])
  })
})

describe('contrato único (src/contrato.json)', () => {
  it('las cabeceras que manda la app las acepta el servidor del teléfono (CORS)', () => {
    const usadas = conjunto(codigoApp.flatMap((r) => [...leer(r).matchAll(/['"](X-[A-Za-z0-9-]+)['"]\s*:/g)].map((m) => m[1])))
    expect(usadas.length, 'no se encontraron cabeceras en la app (¿cambió la forma de escribirlas?)').toBeGreaterThan(4)
    const fuera = usadas.filter((h) => !contrato.cabeceras.app.includes(h))
    expect(fuera, `La app manda cabeceras que no están en contrato.cabeceras.app: ${fuera.join(', ')}. Agrégalas al contrato y a Access-Control-Allow-Headers de servidor.py`).toEqual([])
    const m = servidorPy.match(/"Access-Control-Allow-Headers":\s*"([^"]+)"/)
    expect(m, 'servidor.py debe declarar Access-Control-Allow-Headers').toBeTruthy()
    expect(conjunto(m![1].split(',').map((x) => x.trim())), 'Access-Control-Allow-Headers de servidor.py ≠ contrato.cabeceras.app').toEqual(conjunto(contrato.cabeceras.app))
    const metodos = servidorPy.match(/"Access-Control-Allow-Methods":\s*"([^"]+)"/)![1].split(',').map((x) => x.trim())
    expect(contrato.metodos.filter((x) => !metodos.includes(x)), 'métodos del contrato que servidor.py no permite (CORS)').toEqual([])
  })

  it('la puerta de Cloudflare, sin servidor del teléfono, acepta las cabeceras de las consultas', () => {
    const m = workerIndex.match(/'Access-Control-Allow-Headers':\s*'([^']+)'/)
    expect(m, 'servidor/src/index.js debe declarar Access-Control-Allow-Headers').toBeTruthy()
    const permitidas = m![1].split(',').map((x) => x.trim())
    expect(contrato.cabeceras.consultasSinServidor.filter((h) => !permitidas.includes(h))).toEqual([])
  })

  it('cada ruta del contrato existe en servidor.py y pasa por la puerta; servidor.py no tiene rutas fuera del contrato', () => {
    const registradas = conjunto([...servidorPy.matchAll(/r\.add_(get|put|post|delete)\("([^"]+)"/g)].map((m) => `${m[1].toUpperCase()} ${m[2]}`)
      .filter((r) => !/ \/(AutoPublicador.*)?$/.test(r)))
    expect(contrato.rutas.filter((r) => !registradas.includes(r)), 'rutas del contrato que servidor.py no registra').toEqual([])
    expect(registradas.filter((r) => !contrato.rutas.includes(r)), 'rutas de servidor.py que faltan en el contrato (agrégalas: así se comprueba la puerta)').toEqual([])
    const ejemplo = (ruta: string) => ruta.split(' ')[1].replace('{placa}', 'PRB0123').replace('{id}', 'a'.repeat(32))
    expect(contrato.rutas.filter((r) => !RUTAS_APP.test(ejemplo(r))), 'rutas que la puerta de Cloudflare (RUTAS_APP en servidor/src/puerta.js) no deja pasar').toEqual([])
  })

  it('las rutas que llama la app están en el contrato', () => {
    const llamadas = conjunto(codigoApp.flatMap((r) => [...leer(r).matchAll(/[`'"](\/(?:salud|catalogo|fotos|cambios|ws|consulta|amt|placa)\b[^`'"]*)[`'"]/g)]
      .map((m) => m[1].replace(/\?.*$/, '').replace(/\$\{[^}]+\}/g, 'X'))))
      .filter((l) => !l.endsWith('/') && !l.includes('#')) // enlaces a las páginas (…/catalogo/), no al servidor
    expect(llamadas.length, 'no se encontraron rutas en la app (¿cambió la forma de escribirlas?)').toBeGreaterThan(8)
    const patrones = contrato.rutas.map((r) => new RegExp(`^${r.split(' ')[1].replace(/[.]/g, '\\.').replace(/\{[a-z]+\}/g, '[^/]+')}$`))
    const fuera = llamadas.filter((l) => !patrones.some((p) => p.test(l)))
    expect(fuera, `La app llama rutas que no están en contrato.rutas: ${fuera.join(', ')}`).toEqual([])
  })

  it('la base del teléfono (IndexedDB) sale del contrato en la app y en las pruebas', () => {
    const conVersionFija = [...codigoApp, ...archivos('pruebas', /\.c?js$/)]
      .filter((r) => /indexedDB\.open\(\s*['"]ap-catalogo['"]\s*,\s*\d/.test(leer(r)))
    expect(conVersionFija, 'abren la base con la versión escrita a mano (usa contrato.baseDeDatosTelefono)').toEqual([])
    expect(leer('src/catalogo/repositorio.ts')).toContain('indexedDB.open(BASE, BD.version)')
    const repo = leer('src/catalogo/repositorio.ts')
    const usados = [...repo.matchAll(/(?:IMAGENES|COLA|ESPEJO) = '(\w+)'/g)].map((m) => m[1])
    expect(usados.filter((n) => !(n in contrato.baseDeDatosTelefono.almacenes)), 'almacenes que usa la app y no están en el contrato').toEqual([])
  })

  it('servidor.py tiene la misma versión de contrato y los mismos límites', () => {
    expect(Number(servidorPy.match(/^CONTRATO = (\d+)/m)?.[1]), 'CONTRATO en servidor.py ≠ contrato.version').toBe(contrato.version)
    expect(Number(servidorPy.match(/^MAX_FOTOS = (\d+)/m)?.[1])).toBe(contrato.limites.fotosPorVehiculo)
    const bytes = servidorPy.match(/^MAX_FOTO_BYTES = ([\d *]+)/m)?.[1]
    expect(bytes?.split('*').reduce((a, x) => a * Number(x.trim()), 1)).toBe(contrato.limites.bytesPorFoto)
    // Límites de los datos de un vehículo: la app los pone en sus campos y el servidor rechaza lo que se pase (auditoría 2026-12-16)
    expect(Number(servidorPy.match(/^CARACTERES_POR_DATO = (\d+)/m)?.[1])).toBe(contrato.limites.caracteresPorDato)
    expect(Number(servidorPy.match(/^CARACTERES_DESTACADOS = (\d+)/m)?.[1])).toBe(contrato.limites.caracteresDestacados)
    expect(Number(servidorPy.match(/^PRECIO_MAXIMO = (\d+)/m)?.[1])).toBe(contrato.limites.precioMaximo)
    // Lo que no se ve en el PDF: si las listas no coincidieran, el servidor abriría la app en vano o no la abriría cuando toca
    expect(conjunto([...(servidorPy.match(/^NO_SE_VE = \(([^)]+)\)/m)?.[1] ?? '').matchAll(/"(\w+)"/g)].map((m) => m[1])), 'NO_SE_VE de servidor.py ≠ contrato.noSeVeEnElPdf').toEqual(conjunto(contrato.noSeVeEnElPdf))
  })
})

// Paridad entre lenguajes: lo que corre en la app, en la puerta y en el teléfono da lo mismo con los mismos casos
describe('paridad app ↔ puerta ↔ servidor (casos de src/contrato.json)', async () => {
  const P = contrato.paridad
  const puerta = await import('../servidor/src/index.js')
  const { marcaPuerta } = await import('../servidor/src/puerta.js')
  const { placaCanonica, placaValida } = await import('./servicios/placa')
  const { distanciaHuellas } = await import('./catalogo/huellas')
  const { delGeneral, firmaDe, normalizarUnidad } = await import('./catalogo/inventario')
  it('placa válida: app y puerta', () => {
    for (const [p, ok] of Object.entries(P.placaValida)) expect([placaValida(p), puerta.placaValida(p)], p).toEqual([ok, ok])
  })
  it('variantes de placa (puerta) y placa canónica (catálogo)', () => {
    for (const [p, v] of Object.entries(P.variantesPlaca)) expect(puerta.variantesPlaca(p)).toEqual(v)
    for (const [p, v] of Object.entries(P.placaCanonica)) expect(placaCanonica(p)).toBe(v)
  })
  it('«se les puede decir a los clientes que se vendió»: app y servidor', () => {
    for (const { unidad, vale } of P.decirVendido) expect(normalizarUnidad({ placa: 'TST0001', precio: 1, ...unidad } as Parameters<typeof normalizarUnidad>[0]).decirVendido, JSON.stringify(unidad)).toBe(vale)
  })
  it('qué sale en el catálogo general en PDF y su firma: app y servidor', () => {
    const lista = P.general.casos.map((c) => normalizarUnidad({ agregado: '', ...c.unidad } as unknown as Parameters<typeof normalizarUnidad>[0]))
    const salen = delGeneral(lista)
    for (const { unidad, sale } of P.general.casos) expect(salen.some((u) => u.placa === unidad.placa), JSON.stringify(unidad)).toBe(sale)
    expect(firmaDe(salen)).toBe(P.general.firma)
  })
  it('distancia entre huellas de fotos', () => {
    for (const [a, b, d] of P.distanciaHuellas) expect(distanciaHuellas(String(a), String(b))).toBe(d)
  })
  it('marca de la puerta y datos personales fuera', async () => {
    expect(await marcaPuerta(P.marcaPuerta.secreto)).toBe(P.marcaPuerta.marca)
    expect(puerta.sinDatosPersonales(P.sinDatosPersonales.entrada)).toEqual(P.sinDatosPersonales.salida)
  })
})
