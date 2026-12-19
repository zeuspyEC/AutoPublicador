import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { anotarError, anotarSiEsFalla, anotarUso, enviarUso, usoPendiente } from './uso'
import { almacen } from './almacen'
import { guardarServidor } from './servidorPropio'
import { agrupar, fechaHace } from '../catalogo/Datos'

describe('bitácora de uso de las apps', () => {
  beforeEach(() => {
    const m = new Map<string, string>()
    vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, x: string) => m.set(k, x), removeItem: (k: string) => m.delete(k) })
  })
  afterEach(() => { vi.unstubAllGlobals() })

  it('sin servidor del negocio queda guardado en el teléfono, con identificador y hora', async () => {
    anotarUso('catalogo', 'pdf-generado', { valor: 4, detalle: { hojas: 9 } })
    expect(await enviarUso()).toBe(0)
    const [e] = usoPendiente()
    expect(e).toMatchObject({ tipo: 'pdf-generado', app: 'catalogo', valor: 4, detalle: { hojas: 9 } })
    expect(e.id).toMatch(/^[A-Za-z0-9-]{8,64}$/)
    expect(Number.isNaN(Date.parse(e.momento))).toBe(false)
  })

  it('se manda en lotes con la clave y se borra solo lo que el servidor recibió', async () => {
    guardarServidor({ url: 'http://100.76.1.2:8790', clave: 'k' })
    for (let i = 0; i < 150; i++) anotarUso('autopublicador', 'publicacion-generada')
    const pedidos: { url: string; eventos: number; clave: string }[] = []
    vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit) => {
      const h = init.headers as Record<string, string>
      pedidos.push({ url, eventos: JSON.parse(String(init.body)).eventos.length, clave: h['X-Clave'] })
      return new Response(JSON.stringify({ guardados: 1, descartados: 0 }), { status: 200 })
    }))
    expect(await enviarUso()).toBe(150)
    expect(pedidos.map((p) => p.eventos)).toEqual([100, 50])
    expect(pedidos.every((p) => p.url === 'http://100.76.1.2:8790/catalogo/uso' && p.clave === 'k')).toBe(true)
    expect(usoPendiente()).toEqual([])
  })

  it('si el servidor falla (antiguo o sin señal) nada se pierde', async () => {
    guardarServidor({ url: 'http://100.76.1.2:8790', clave: 'k' })
    anotarUso('placas', 'apertura')
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":"no existe"}', { status: 404 })))
    expect(await enviarUso()).toBe(0)
    expect(usoPendiente()).toHaveLength(1)
  })

  it('los avisos de falla se anotan como error, sin la clave y sin repetirse en 30 s; los «Listo…» no', () => {
    anotarSiEsFalla('catalogo', 'pdf', 'No se pudo crear el PDF: Invalid argument passed to jsPDF.scale')
    anotarSiEsFalla('catalogo', 'pdf', 'No se pudo crear el PDF: Invalid argument passed to jsPDF.scale') // el mismo, enseguida
    anotarSiEsFalla('catalogo', 'aviso', 'Listo: 3 vehículos nuevos y 9 fotos subidas')
    anotarSiEsFalla('placas', 'consulta', '')
    anotarSiEsFalla('autopublicador', 'aviso', 'Este teléfono no tiene espacio para guardar más')
    anotarError('catalogo', 'promesa', 'Failed to fetch https://x.workers.dev/catalogo#clave=SECRETO123&y=1')
    const errores = usoPendiente().filter((e) => e.tipo === 'error')
    expect(errores.map((e) => e.detalle)).toEqual([
      { origen: 'pdf', mensaje: 'No se pudo crear el PDF: Invalid argument passed to jsPDF.scale' },
      { origen: 'aviso', mensaje: 'Este teléfono no tiene espacio para guardar más' },
      { origen: 'promesa', mensaje: 'Failed to fetch https://x.workers.dev/catalogo#clave=••••&y=1' },
    ])
    expect(JSON.stringify(usoPendiente())).not.toContain('SECRETO123')
  })

  it('guarda como mucho 300 pendientes (los más recientes)', () => {
    for (let i = 0; i < 310; i++) anotarUso('catalogo', 'lista-compartida', { valor: i })
    const p = usoPendiente()
    expect(p).toHaveLength(300)
    expect(p[0].valor).toBe(10)
  })
})

describe('pantalla de datos', () => {
  it('la fecha de Ecuador (UTC-5)', () => {
    expect(fechaHace(0, new Date('2026-12-03T03:00:00Z'))).toBe('2026-12-02') // 22:00 del día anterior en Quito
    expect(fechaHace(29, new Date('2026-12-03T15:00:00Z'))).toBe('2026-11-04')
  })

  it('más de un mes se agrupa por semana', () => {
    const dia = (i: number) => ({ fecha: `2026-10-${String(i + 1).padStart(2, '0')}`, ingresados: 1, vendidos: i % 2, disponibles: 0 })
    expect(agrupar(Array.from({ length: 10 }, (_, i) => dia(i)))).toHaveLength(10)
    const semanas = agrupar(Array.from({ length: 31 }, (_, i) => dia(i)).concat(Array.from({ length: 5 }, (_, i) => ({ ...dia(i), fecha: `2026-11-0${i + 1}` }))))
    expect(semanas).toHaveLength(6)
    expect(semanas[0]).toEqual({ etiqueta: 'sem. 01/10', ingresados: 7, vendidos: 3 })
  })
})

describe('lo guardado en el teléfono puede estar dañado (RC-34)', () => {
  const con = (x: string) => vi.stubGlobal('localStorage', { getItem: () => x, setItem: () => {}, removeItem: () => {} })
  afterEach(() => { vi.unstubAllGlobals() })
  for (const x of ['{', 'null', '[]', '{}', '[null]', '123', '"x"', '[{}]', '{"a":1}']) it(`${x} no rompe nada`, () => {
    con(x)
    expect(almacen.historial()).toEqual([])
    expect(almacen.placas()).toEqual([])
    expect(almacen.perfil()).toBeNull()
    expect(almacen.ajustes().beneficios.length).toBeGreaterThan(0)
    expect(Array.isArray(usoPendiente())).toBe(true)
  })
  it('lo bueno se conserva aunque haya algo dañado al lado', () => {
    con('[null,{"id":"a","titulo":"t","vehiculo":{}},{"id":3}]')
    expect(almacen.historial().map((p) => p.id)).toEqual(['a'])
  })
})
