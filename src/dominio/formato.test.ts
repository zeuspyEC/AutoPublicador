import { describe, expect, it } from 'vitest'
import { dinero, fechaLarga, km, miles, plano, precio, sinMarcas } from './formato'

describe('formatos únicos de la app (reemplazan las copias que había en cada pantalla)', () => {
  it('texto: lo mismo que daban sinTildes, plano y comparable', () => {
    expect(plano('Camión ÑANDÚ')).toBe('camion nandu')
    expect(sinMarcas('Ñandú')).toBe('Nandu')
  })
  it('miles: como las cuatro copias (vacío si no hay número)', () => {
    expect([miles('13900'), miles(98000), miles(''), miles('0')]).toEqual(['13.900', '98.000', '', '0'])
  })
  it('dinero: el mismo «$1.707,17» que daban plantillas (sin $) e informe', () => {
    expect([dinero(1707.17), dinero(83.78), dinero(0)]).toEqual(['$1.707,17', '$83,78', '$0,00'])
  })
  it('precio, km y fecha larga', () => {
    expect([precio(3990), precio(3990.5), km(98000)]).toEqual(['$3.990', '$3.990,50', '98.000 km'])
    expect(fechaLarga(new Date(2026, 11, 2))).toBe('2 de diciembre de 2026')
  })
})
