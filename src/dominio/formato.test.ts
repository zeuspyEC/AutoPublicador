import { describe, expect, it } from 'vitest'
import { conNegritas, dinero, fechaLarga, km, miles, negrita, plano, precio, sinMarcas, sinNegrita } from './formato'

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

describe('negritas para pegar en Facebook', () => {
  const cp = (s: string) => [...s].map((c) => c.codePointAt(0)!.toString(16))
  it('letras y números pasan a «Matemáticas Sans-Serif Negrita»; lo demás no cambia', () => {
    expect(negrita('Kia 2016')).toBe('𝗞𝗶𝗮 𝟮𝟬𝟭𝟲')
    expect(cp(negrita('Az09'))).toEqual(['1d5d4', '1d607', '1d7ec', '1d7f5'])
    expect(negrita('🔥 $ | ¡! 📲')).toBe('🔥 $ | ¡! 📲')
  })
  it('tildes y ñ quedan normales (sin marcas combinadas que se ven como cuadritos) y todo vuelve a ser igual', () => {
    expect(negrita('DÍA Año')).toBe('𝗗Í𝗔 𝗔ñ𝗼')
    expect(negrita('Matrícula')).not.toMatch(/\p{M}/u)
    expect(negrita('Í'.normalize('NFD'))).toBe('Í') // aunque llegue descompuesta
    for (const t of ['ÚNICO DUEÑO', 'Matrícula al día', 'CAMIÓN 4X4 $28.500', 'pingüino']) expect(sinNegrita(negrita(t))).toBe(t)
  })
  it('«Sin negritas» deja el texto idéntico', () => {
    const t = '🔥 REMATO KIA RIO 2016 $11.500 📲 0987.654.321'
    expect(conNegritas(t, 'ninguna', ['Kia', 'Rio', '2016'])).toBe(t)
  })
  it('el teléfono y los enlaces nunca cambian (se pueden marcar y abrir)', () => {
    for (const tel of ['0987.654.321', '0987--654--321', '0987 654 321', '+593 98 765 4321']) {
      const r = conNegritas(`VENDO KIA $11.500 📲 ${tel}`, 'todo')
      expect(r.endsWith(tel), tel).toBe(true)
      expect(r).toContain('𝗩𝗘𝗡𝗗𝗢')
    }
    expect(conNegritas('Mira: https://wa.me/593987654321', 'todo')).toContain('https://wa.me/593987654321')
  })
  it('título «Lo importante»: marca, modelo y año normales (búsqueda); gancho y precio en negrita', () => {
    const r = conNegritas('🔥 REMATO KIA RIO 2016 $11.500 1.4L 📲 0987.654.321', 'destacado', ['Kia', 'Rio', '', '2016'])
    expect(r).toBe('🔥 𝗥𝗘𝗠𝗔𝗧𝗢 KIA RIO 2016 $𝟭𝟭.𝟱𝟬𝟬 𝟭.𝟰𝗟 📲 0987.654.321')
    expect(sinNegrita(r)).toBe('🔥 REMATO KIA RIO 2016 $11.500 1.4L 📲 0987.654.321')
  })
  it('descripción «Lo importante»: encabezados, etiquetas y precios en negrita; el resto normal', () => {
    const d = ['💎 DETALLES DEL VEHÍCULO:', '✅ Año: 2016', '💲 Precio: $11.500 — negociable', 'Excelente estado.', '📲 0987.654.321'].join('\n')
    expect(conNegritas(d, 'destacado', [], 'descripcion').split('\n')).toEqual([
      negrita('💎 DETALLES DEL VEHÍCULO:'), `✅ ${negrita('Año:')} 2016`, `💲 ${negrita('Precio:')} ${negrita('$11.500')} — negociable`, 'Excelente estado.', '📲 0987.654.321',
    ])
    expect(sinNegrita(conNegritas(d, 'todo', [], 'descripcion'))).toBe(d)
  })
})
