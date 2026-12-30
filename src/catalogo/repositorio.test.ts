import { describe, expect, it } from 'vitest'
import { UNIDAD_VACIA, type Unidad } from './inventario'
import { aplicarCambioFotos, camposDistintos, carpetasEnEspera, combinar, conProgreso, fotosDetenidas, seDescarto, type Procesamiento, resumenMarketplace, type Foto } from './repositorio'

const u = (cambios: Partial<Unidad> = {}): Unidad => ({ ...UNIDAD_VACIA, placa: 'TST4567', precio: 5000, agregado: '2026-11-29T00:00:00Z', ...cambios })

describe('sin conexión: combinar lo de dos teléfonos (nunca gana solo el último)', () => {
  it('lo que pone el servidor (edición, fecha) no cuenta como cambio', () => {
    expect(camposDistintos(u({ edicion: 3, actualizado: 'x' }), u({ edicion: 1, actualizado: 'y' }))).toEqual([])
    expect(camposDistintos(u({ precio: 4800 }), u())).toEqual(['precio'])
    expect(camposDistintos(u(), null)).toContain('placa')
  })

  it('datos distintos en cada teléfono: se juntan los dos cambios, sin conflicto', () => {
    const original = u({ edicion: 1 })
    const mia = u({ edicion: 1, precio: 4800 })                       // sin señal: este teléfono bajó el precio
    const servidor = u({ edicion: 2, color: 'Rojo' })                 // mientras tanto otro cambió el color
    const { unida, choques } = combinar(mia, original, servidor)
    expect(choques).toEqual([])
    expect([unida.precio, unida.color, unida.edicion]).toEqual([4800, 'Rojo', 2])
  })

  it('el mismo dato con valores distintos: conflicto para elegir; el resto se combina', () => {
    const original = u({ edicion: 1, kilometraje: '100000' })
    const mia = u({ edicion: 1, kilometraje: '100000', precio: 4700, color: 'Azul' })
    const servidor = u({ edicion: 2, kilometraje: '120000', precio: 4900 })
    const { unida, choques } = combinar(mia, original, servidor)
    expect(choques).toEqual(['precio'])
    expect([unida.precio, unida.color, unida.kilometraje]).toEqual([4900, 'Azul', '120000']) // el precio queda el del servidor hasta elegir
  })

  it('«se puede decir que se vendió» se combina como los demás datos; que falte (copia o servidor anterior) no es un cambio', () => {
    const sin = (x: Unidad) => { const { decirVendido: _, ...resto } = x; return resto as Unidad }
    const original = u({ edicion: 1, estado: 'vendido' })
    // Este teléfono lo marcó y otro cambió el precio: quedan los dos cambios
    const a = combinar(u({ edicion: 1, estado: 'vendido', decirVendido: true }), original, u({ edicion: 2, estado: 'vendido', precio: 4500 }))
    expect([a.choques, a.unida.decirVendido, a.unida.precio]).toEqual([[], true, 4500])
    // Otro lo marcó y este cambió el color sin saberlo, con una copia guardada antes de que existiera el dato: no se desmarca ni se pregunta
    const b = combinar(u({ edicion: 1, estado: 'vendido', color: 'Rojo' }), sin(original), u({ edicion: 2, estado: 'vendido', decirVendido: true }))
    expect([b.choques, b.unida.decirVendido, b.unida.color]).toEqual([[], true, 'Rojo'])
    expect(camposDistintos(u({ estado: 'vendido' }), sin(original))).toEqual([])
    expect(camposDistintos(u({ estado: 'vendido', decirVendido: true }), sin(original))).toEqual(['decirVendido'])
  })

  it('lo que se contesta a los clientes: vacío y ausente son «sin anotar»; se combina como lo demás (contrato 15)', () => {
    const sin = (x: Unidad) => { const { detalles: _, visita: __, pruebaManejo: ___, soloContado: ____, aire: _____, ...resto } = x; return resto as Unidad }
    expect(camposDistintos(u(), sin(u()))).toEqual([]) // el servidor no guarda los vacíos
    expect(camposDistintos(u({ visita: 'cita', detalles: [{ tipo: 'golpe', texto: 'Puerta' }] }), sin(u())).sort()).toEqual(['detalles', 'visita'])
    const { unida, choques } = combinar(u({ edicion: 1, color: 'Rojo' }), sin(u({ edicion: 1 })), sin(u({ edicion: 2 })) && { ...sin(u({ edicion: 2 })), visita: 'patio' })
    expect([choques, unida.visita, unida.color]).toEqual([[], 'patio', 'Rojo'])
  })

  it('la fecha de venta la pone el servidor: no es un cambio ni un conflicto', () => {
    expect(camposDistintos(u({ estado: 'vendido', vendidoEl: '2026-12-24T10:00:00.000Z' }), u({ estado: 'vendido' }))).toEqual([])
  })

  it('un servidor anterior que contesta «guardado» y descarta un dato nuevo se nota', () => {
    const { detalles: _, visita: __, pruebaManejo: ___, soloContado: ____, aire: _____, ...anterior } = u({ precio: 4000 })
    expect(seDescarto(u({ precio: 4000 }), anterior)).toBe(false) // nada anotado: nada que perder
    expect(seDescarto(u({ precio: 4000, soloContado: 'si' }), anterior)).toBe(true)
    expect(seDescarto(u({ precio: 4000, soloContado: 'si' }), { ...anterior, soloContado: 'si' })).toBe(false)
    expect(seDescarto(u({ precio: 4000, aire: 'mantenimiento' }), anterior)).toBe(true)
  })

  it('los dos llegaron al mismo valor: no es conflicto', () => {
    const { choques } = combinar(u({ precio: 4500 }), u(), u({ precio: 4500, edicion: 2 }))
    expect(choques).toEqual([])
  })

  it('compara también datos con estructura (correcciones de la ficha)', () => {
    const original = u({ manual: { anio: '1995' } })
    const { choques, unida } = combinar(u({ manual: { anio: '1996' } }), original, u({ manual: { anio: '1995' }, color: 'Gris' }))
    expect(choques).toEqual([])
    expect([unida.manual, unida.color]).toEqual([{ anio: '1996' }, 'Gris'])
  })
})

describe('datos que pone el sistema', () => {
  it('la fecha de alta y la consulta oficial nunca se le preguntan a la persona', () => {
    const o = { ...UNIDAD_VACIA, placa: 'TST4567', precio: 4200, agregado: '2026-12-03T02:40:34.000Z' } as Unidad
    const mia = { ...o, agregado: '2026-12-03T02:40:34.100Z', precio: 4300, consulta: { consultado: 'a' } } as unknown as Unidad
    const srv = { ...o, agregado: '2026-12-03T02:40:34.050Z', consulta: { consultado: 'b' } } as unknown as Unidad
    const { unida, choques } = combinar(mia, o, srv)
    expect(choques).toEqual([])
    expect([unida.precio, unida.agregado, (unida.consulta as unknown as { consultado: string }).consultado]).toEqual([4300, '2026-12-03T02:40:34.050Z', 'b'])
  })
})

describe('fotos para Marketplace (v0.35): solo cuentan como listas las que el servidor terminó', () => {
  const f = (id: string, procesada?: Foto['procesada']): Foto => ({ id, placa: 'TST4567', orden: 0, url: `/fotos/TST4567/${id}.jpg`, procesada })
  const lista = (personasVisibles = 0): Foto['procesada'] => ({ estado: 'lista', url: '/x', recortada: true, personasQuitadas: 0, personasFuera: 0, personasVisibles })
  it('sin datos del servidor (fotos locales o servidor anterior) no se muestra nada', () => {
    expect(resumenMarketplace([f('a'), f('b')])).toBeNull()
  })
  it('pendientes, con error y con alguien junto al vehículo se cuentan aparte', () => {
    expect(resumenMarketplace([f('a', lista()), f('b', lista(1)), f('c', { estado: 'pendiente' }), f('d', { estado: 'error', error: 'x' }), f('e')]))
      .toEqual({ listas: 2, pendientes: 2, errores: 1, visibles: 1, porRevisar: 1 }) // «e» (recién subida, aún sin estado) cuenta como pendiente
  })
  it('el progreso es el que avisa el servidor, solo en su foto, y un aviso atrasado no pisa una foto ya lista', () => {
    const paso = { etapa: 'borrando', texto: 'Eliminando personas y reconstruyendo el fondo' }
    const fotos = [f('a', { estado: 'pendiente', actualizando: true }), f('b', { estado: 'pendiente' }), f('c', lista())]
    const con = conProgreso(fotos, 'a', paso)
    expect(con[0].procesada).toEqual({ estado: 'pendiente', actualizando: true, progreso: paso })
    expect(con[1]).toBe(fotos[1])
    expect(conProgreso(fotos, 'c', paso)).toBe(fotos)
    expect(conProgreso(fotos, 'no-existe', paso)).toBe(fotos)
  })
})

describe('fotos en la cola que el servidor ya guardó (RC-13)', () => {
  const servidor = (id: string, sha256: string): Foto => ({ id, placa: 'TST4567', orden: 0, url: `/${id}`, sha256, estado: 'verificada' })
  const enCola = (id: string, sha256: string): { tipo: 'foto'; foto: Foto } => ({ tipo: 'foto', foto: { id, placa: 'TST4567', orden: 999, url: 'blob:x', sha256, estado: 'subiendo' } })
  const ver = (del: Foto[], ...cambios: Parameters<typeof aplicarCambioFotos>[1][]) => {
    const ya = new Map<string, string>()
    return cambios.reduce((l, c) => aplicarCambioFotos(l, c, ya), del).map((f) => f.id)
  }
  it('el aviso del servidor llega antes que el fin de la subida: la foto sale una sola vez y las demás no se corren', () => {
    expect(ver([servidor('s1', 'A')], enCola('c1', 'A'), enCola('c2', 'B'), enCola('c3', 'C'))).toEqual(['s1', 'c2', 'c3'])
  })
  it('«Hacer principal» y «Quitar» pedidos con el identificador de la cola valen para la foto ya guardada', () => {
    const dos = [servidor('s1', 'A'), servidor('s2', 'B')]
    expect(ver(dos, enCola('c2', 'B'), { tipo: 'ordenar', ids: ['c2', 's1'] })).toEqual(['s2', 's1'])
    expect(ver(dos, enCola('c2', 'B'), { tipo: 'borrarFoto', id: 'c2' })).toEqual(['s1'])
  })
  it('fotos distintas, o sin huella para compararlas, nunca se esconden', () => {
    expect(ver([servidor('s1', 'A')], enCola('c1', 'Z'), enCola('c2', ''))).toEqual(['s1', 'c1', 'c2'])
    expect(ver([], enCola('c1', 'A'), enCola('c2', 'A'))).toEqual(['c1', 'c2'])
  })
})

describe('estado verdadero de la preparación de fotos', () => {
  const p = (estado: Procesamiento['estado']) => fotosDetenidas({ estado, texto: 'por qué' })
  it('solo dice que avanza cuando de verdad avanza', () => {
    expect([p('activo'), p('alDia')]).toEqual([null, null])
    expect((['pausado', 'pendiente', 'recuperando', 'fallido', 'apagado'] as const).map((e) => p(e)?.titulo))
      .toEqual(['Fotos en pausa', 'Fotos en espera', 'Recuperándose', 'Fotos detenidas', 'Fotos sin preparar'])
    expect([p('fallido')?.grave, p('recuperando')?.grave, p('pausado')?.texto]).toEqual([true, false, 'por qué'])
  })
  it('sin conexión no inventa un estado; con un servidor anterior se comporta como antes', () => {
    expect(fotosDetenidas(null)?.titulo).toBe('Sin conexión')
    expect(fotosDetenidas(undefined)).toBeNull()
  })
})

describe('carpetas compartidas detenidas', () => {
  const p = (ruta: string, estado: string, detalle: string | null) => ({ ruta, placa: null, estado, motivo: 'motivo', detalle, momento: '' })
  const entrada = (problemas: ReturnType<typeof p>[]) => ({ activa: true, ultimaRevision: null, ultimoError: null, cuentas: {}, problemas, ultimaRecibida: null })
  it('una por carpeta, con el motivo más reciente; las que se están leyendo o ya se decidieron no salen', () => {
    expect(carpetasEnEspera(entrada([
      p('camioneta/b.jpg', 'buscando', 'Carpeta «camioneta»: la placa se leyó en 1 foto de 2 (hacen falta 2).'),
      p('camioneta/a.jpg', 'buscando', 'Carpeta «camioneta»: leyendo las fotos (1 de 2)'),
      p('leyendo/a.jpg', 'buscando', 'Carpeta «leyendo»: leyendo las fotos (1 de 9)'),
      p('lista/a.jpg', 'buscando', 'Carpeta «lista»: placa PBA1234 (leída en 2 de 3 fotos)'),
      p('PBA1234/x.heic', 'formato', 'HEIC no se puede leer aquí'),
    ]))).toEqual([{ carpeta: 'camioneta', motivo: 'la placa se leyó en 1 foto de 2 (hacen falta 2).' }])
    expect(carpetasEnEspera(undefined)).toEqual([])
  })
})
