import { describe, expect, it } from 'vitest'
import { fichaDe, faltantesDe, formatoCilindraje, textoWhatsApp, UNIDAD_VACIA, valorFicha, type Unidad } from '../catalogo/inventario'
import { partirLista } from './etiquetas'
import { completarUnidad, completarVehiculo, listaCampos, pendientes, urgentes } from './pendientes'
import { comentarios, descripciones, GRUPOS_TITULO, titulos } from './plantillas'
import { camposCambiados, cambiosParaUnidad, cambiosParaVehiculo, filtrarCambios, motorDeCilindraje, precioAnteriorTras } from './sincronia'
import { BENEFICIOS_PREDETERMINADOS, VEHICULO_VACIO, type Perfil, type Vehiculo } from './tipos'

const perfil: Perfil = { nombre: 'Vendedor de Prueba', telefono: '0987654321', estiloTelefono: 'puntos', horario: '' }
const ctx = (v: Vehiculo) => ({ v, perfil, beneficios: BENEFICIOS_PREDETERMINADOS })
const kia: Vehiculo = { ...VEHICULO_VACIO, marca: 'Kia', modelo: 'Rio', anio: '2016', motor: '1.4', precio: '11500' }
const unidad = (u: Partial<Unidad> = {}): Unidad => ({ ...UNIDAD_VACIA, placa: 'PBA1234', precio: 11500, agregado: '2026-11-28', ...u })

describe('precio anterior automático', () => {
  it('si baja respecto al precio con el que se empezó, ese queda como «antes»', () => {
    expect(precioAnteriorTras(11000, 12000)).toBe(12000)
    expect(precioAnteriorTras(10500, 11000, 12000)).toBe(12000) // se conserva el original más alto
    expect(precioAnteriorTras(12500, 12000, 12000)).toBe(0) // si sube, ya no hay rebaja
    expect(precioAnteriorTras(11800, 12000, 0)).toBe(12000)
    expect(precioAnteriorTras(0, 12000, 12000)).toBe(12000) // borrar el precio mientras se escribe no pierde el anterior
    expect(precioAnteriorTras(9000, 0, 0)).toBe(0) // primer precio: nada que comparar
  })
  it('con rebaja: títulos «Nuevo precio» primero, plantilla propia y respuestas que la anuncian', () => {
    const v = { ...kia, precioAnterior: '12000' }
    const t = titulos(ctx(v))
    expect(t[0].grupo).toBe('rebaja')
    expect(t.filter((x) => x.grupo === 'rebaja').length).toBe(4)
    for (const x of t.filter((y) => y.grupo === 'rebaja')) expect(x.texto).toMatch(/\$12\.000/)
    const d = descripciones(ctx(v))
    expect(d[0].id).toBe('rebaja')
    expect(d[0].texto).toContain('❌ Antes: $12.000')
    expect(d[0].texto).toContain('✅ AHORA: $11.500')
    expect(d[0].texto).toContain('🤑 Te ahorras $500')
    expect(comentarios(ctx(v)).find((x) => x.id === 'precio')!.texto).toContain('Antes $12.000, ahora $11.500')
    // Sin rebaja (o si el «anterior» es menor), no se menciona nada
    for (const w of [kia, { ...kia, precioAnterior: '9000' }]) {
      expect(titulos(ctx(w)).some((x) => x.grupo === 'rebaja')).toBe(false)
      expect(descripciones(ctx(w)).some((x) => x.id === 'rebaja')).toBe(false)
    }
  })
})

describe('títulos por tipo: todos con precio y número', () => {
  it('cada tipo tiene varias redacciones y todas llevan el precio y el teléfono al final', () => {
    const v = { ...kia, matricula: 'Al día 2025', ceroMultas: true, aTodaPrueba: true, kilometraje: '85000', equipamiento: ['Aire acondicionado', 'Pantalla Android', 'Aros'] }
    const t = titulos(ctx(v))
    const porGrupo = Object.groupBy(t, (x) => x.grupo)
    for (const g of ['vendo', 'cambio', 'oportunidad', 'remate', 'llevate', 'ganga', 'urgente', 'contado', 'confianza', 'equipo', 'pregunta', 'directo']) expect(porGrupo[g]?.length ?? 0, g).toBeGreaterThanOrEqual(3)
    for (const x of t) {
      expect(x.texto, x.id).toContain('$11.500')
      expect(x.texto, x.id).toMatch(/0987\.654\.321$/)
      expect([...x.texto].length, x.id).toBeLessThanOrEqual(100)
      expect(GRUPOS_TITULO.some((g) => g.id === x.grupo), x.id).toBe(true)
    }
  })
  it('un nombre largo recorta lo opcional, nunca el precio ni el número', () => {
    const v = { ...kia, marca: 'Mercedes-Benz', modelo: 'Clase GLE Coupé', version: 'AMG Line 4Matic Plus', motor: '3.0', transmision: 'Automática' as const, matricula: 'Al día 2025', aTodaPrueba: true, kilometraje: '45000' }
    for (const x of titulos(ctx(v))) { expect(x.texto, x.id).toContain('$11.500'); expect(x.texto, x.id).toMatch(/0987\.654\.321$/) }
  })
  it('precio fijo y sin cambio: ningún título lo contradice', () => {
    const t = titulos(ctx({ ...kia, negociable: false, recibeCambio: false }))
    for (const x of t) expect(x.texto, x.id).not.toMatch(/negociable|vendo ?\/\/ ?cambio|parte de pago|recibo tu/i)
    expect(t.some((x) => x.grupo === 'cambio')).toBe(false)
  })
  it('sin precio: los títulos siguen saliendo (sin inventar uno) y los de remate no', () => {
    const t = titulos(ctx({ ...kia, precio: '' }))
    expect(t.length).toBeGreaterThan(10)
    expect(t.some((x) => x.grupo === 'remate')).toBe(false)
    for (const x of t) expect(x.texto).not.toMatch(/\$|undefined|NaN/)
  })
})

describe('etiquetas y características separadas', () => {
  it('cada característica escrita con comas queda por separado', () => {
    expect(partirLista('llantas nuevas,aros ; sensores + alarma.')).toEqual(['Llantas nuevas', 'Aros', 'Sensores', 'Alarma'])
    expect(partirLista('  ,  ')).toEqual([])
  })
  it('las etiquetas propias van en su propio bloque, separadas por líneas en blanco del precio y de los pagos', () => {
    const v = { ...kia, etiquetas: ['Llantas nuevas', 'Recién pintado'] }
    for (const d of descripciones(ctx(v))) {
      const ls = d.texto.split('\n')
      const i = ls.findIndex((l) => l.startsWith('🏷️ Llantas nuevas'))
      if (i < 0) continue
      const fin = ls.findIndex((l, k) => k > i && !l.startsWith('🏷️'))
      expect(ls[i - 1], d.id).toBe('') // nunca pegada a la línea anterior
      expect(ls[fin], d.id).toBe('') // ni a la siguiente (precio o pagos)
    }
  })
  it('«Lo que ofrece» incluye el equipamiento sin repetir', () => {
    const v = { ...kia, equipamiento: ['Aire acondicionado', 'Llantas nuevas'], etiquetas: ['Llantas nuevas'] }
    const t = comentarios(ctx(v)).find((x) => x.id === 'destacados')!.texto
    expect(t).toContain('aire acondicionado · llantas nuevas')
    expect(t.match(/llantas nuevas/gi)).toHaveLength(1)
  })
})

describe('ficha del catálogo con correcciones del vendedor', () => {
  it('cilindraje en cualquier formato', () => {
    expect(formatoCilindraje('1,6')).toBe('1.6 L')
    expect(formatoCilindraje('1600')).toBe('1.6 L')
    expect(formatoCilindraje('2')).toBe('2.0 L')
    expect(formatoCilindraje('150cc')).toBe('150 cc')
    expect(formatoCilindraje('1.4 L')).toBe('1.4 L')
    expect(motorDeCilindraje('1.6 L')).toBe('1.6')
    expect(motorDeCilindraje('1600')).toBe('1.6')
    expect(motorDeCilindraje('150 cc')).toBe('150 cc')
  })
  it('sin datos oficiales, lo escrito a mano arma la ficha y deja de faltar', () => {
    const u = unidad({ error: 'sin respuesta' })
    expect(faltantesDe(u)).toEqual(expect.arrayContaining(['marca', 'modelo', 'año', 'cilindraje']))
    const c = unidad({ error: 'sin respuesta', manual: { marca: 'Chevrolet', modelo: 'Aveo Family', anio: '2012', cilindraje: '1,5', carroceria: 'sedán' } })
    const f = fichaDe(c)
    expect([f.marca, f.modelo, f.anio]).toEqual(['Chevrolet', 'Aveo Family', '2012'])
    expect(f.datos).toEqual(expect.arrayContaining([['Cilindraje', '1.5 L'], ['Carrocería', 'Sedán']]))
    expect(faltantesDe(c)).not.toEqual(expect.arrayContaining(['marca', 'cilindraje']))
    expect(valorFicha(c, 'pais')).toBe('')
  })
  it('el PDF y WhatsApp anuncian la rebaja', () => {
    const u = unidad({ manual: { marca: 'Kia', modelo: 'Rio', anio: '2016' }, precio: 3990, precioAnterior: 4490 })
    expect(textoWhatsApp([u], { telefono: '', ubicacion: '' }, 'Negocio')).toContain('*$3.990* (antes ~$4.490~)')
  })
})

describe('avisos de datos por completar', () => {
  const pub = (id: string, v: Partial<Vehiculo>, placa?: string, estado?: 'vendido') => ({ id, fecha: '', texto: '', vehiculo: { ...VEHICULO_VACIO, ...v }, origenes: {}, titulo: '', descripcion: '', placa, estado })
  it('lista lo que falta, primero lo importante; el catálogo manda sobre la publicación de la misma placa; los vendidos no cuentan', () => {
    const l = pendientes(
      [pub('a', { marca: 'Kia', modelo: 'Rio', anio: '2016', precio: '9000', kilometraje: '80000', transmision: 'Manual' }), pub('b', { marca: 'Kia' }, 'PBA1234'), pub('c', {}, undefined, 'vendido')],
      [unidad({ manual: { marca: 'Chevrolet', modelo: 'Aveo', anio: '2012' }, error: 'x' })],
      { PBA1234: 0 },
    )
    expect(l.map((p) => p.clave)).toEqual(['PBA1234', 'a'])
    expect(l[0].faltan).toEqual(['cilindraje', 'kilometraje', 'transmision', 'combustible', 'color', 'fotos'])
    expect(l[0].nombre).toBe('Chevrolet Aveo 2012')
    expect(l[1].faltan).toEqual(['cilindraje'])
    expect(urgentes(l).length).toBe(2)
    expect(listaCampos(['precio', 'anio', 'cilindraje'])).toBe('precio, año y cilindraje')
  })
  it('completar desde el aviso: en el catálogo como corrección del vendedor; en la publicación con el formato correcto', () => {
    expect(completarUnidad(unidad(), 'cilindraje', '1600')).toEqual({ manual: { cilindraje: '1600' } })
    expect(completarUnidad(unidad(), 'precio', '3.990')).toEqual({ precio: 3990 })
    expect(completarUnidad(unidad(), 'kilometraje', '120.000 km')).toEqual({ kilometraje: '120000' })
    expect(completarVehiculo('cilindraje', '1600')).toEqual(['motor', '1.6'])
    expect(completarVehiculo('precio', '11.500')).toEqual(['precio', '11500'])
    expect(completarVehiculo('anio', '2012 ')).toEqual(['anio', '2012'])
    expect(completarVehiculo('fotos', 'x')).toBeNull()
  })
})

describe('sincronía catálogo ↔ AutoPublicador (misma placa)', () => {
  it('lo editado en la publicación viaja a la unidad; lo que vino de fuentes oficiales no', () => {
    const v = { ...kia, precio: '10990', precioAnterior: '11500', kilometraje: '90000', color: 'Rojo', motor: '1.6' }
    const c = cambiosParaUnidad(unidad(), v, { precio: 'manual', precioAnterior: 'auto', kilometraje: 'manual', color: 'sri', motor: 'manual' })
    expect(c).toEqual({ precio: 10990, precioAnterior: 11500, kilometraje: '90000', manual: { cilindraje: '1.6' } })
    // Ya iguales: nada que enviar (así no hay bucles)
    expect(cambiosParaUnidad(unidad({ ...c!, manual: { cilindraje: '1.6 L' } }), v, { precio: 'manual', precioAnterior: 'auto', kilometraje: 'manual', motor: 'manual' })).toBeNull()
  })
  it('publicación nueva con una placa del catálogo: completa lo vacío y detecta la rebaja', () => {
    const u = unidad({ precio: 12000, kilometraje: '80000', manual: { cilindraje: '1600' } })
    const c = cambiosParaVehiculo({ ...kia, motor: '', precio: '11500' }, { precio: 'texto' }, u, true)!
    expect(c.v).toEqual({ precioAnterior: '12000', kilometraje: '80000', motor: '1.6' })
    const sinPrecio = cambiosParaVehiculo({ ...kia, precio: '' }, {}, u, true)!
    expect(sinPrecio.v.precio).toBe('12000')
    expect(sinPrecio.v.precioAnterior).toBeUndefined()
  })
  it('un cambio en el catálogo solo aplica los campos que cambiaron', () => {
    const antes = unidad({ negociable: true }), despues = { ...antes, precio: 10990, precioAnterior: 11500 }
    const campos = camposCambiados(antes, despues)
    expect([...campos].sort()).toEqual(['precio', 'precioAnterior'])
    const c = filtrarCambios(cambiosParaVehiculo({ ...kia, negociable: false }, {}, despues), campos)!
    expect(c.v).toEqual({ precio: '10990', precioAnterior: '11500' }) // «negociable» de la publicación no se toca
    expect(c.o).toEqual({ precio: 'catalogo', precioAnterior: 'catalogo' })
  })
  it('las correcciones de la ficha del catálogo llegan a la publicación', () => {
    const despues = unidad({ manual: { cilindraje: '1,4', carroceria: 'Hatchback' } })
    const c = filtrarCambios(cambiosParaVehiculo(kia, {}, despues), camposCambiados(unidad(), despues))!
    expect(c.v).toEqual({ carroceria: 'Hatchback' }) // el motor ya era 1.4
  })
})
