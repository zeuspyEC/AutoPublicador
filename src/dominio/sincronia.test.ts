import { describe, expect, it } from 'vitest'
import { conOficial, publicacionDeUnidad } from '../servicios/sincronizar'
import { diferenciasDe, fichaDe, faltantesDe, formatoCilindraje, itemFeria, nombreCorto, textoWhatsApp, UNIDAD_VACIA, valorFicha, type Unidad } from '../catalogo/inventario'
import { partirLista } from './etiquetas'
import { completarUnidad, completarVehiculo, listaCampos, pendientes, urgentes } from './pendientes'
import { CANTIDAD_RECOMENDADOS, comentarios, deClase, descripciones, feria, GRUPOS_TITULO, MAX_FERIA, respuestaCliente, titulos, ventajas, type ItemFeria } from './plantillas'
import { tieneNumeroLimpio } from './telefono'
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

describe('títulos comerciales con las ventajas reales y recomendados', () => {
  const completo = { ...kia, matricula: 'Al día 2025', ceroMultas: true, aTodaPrueba: true, kilometraje: '85000', transmision: 'Automática' as const, equipamiento: ['Aire acondicionado', 'Pantalla Android', 'Aros'] }
  it('tipos nuevos con varias redacciones cada uno', () => {
    const porGrupo = Object.groupBy(titulos(ctx(completo)), (x) => x.grupo)
    for (const g of ['ventajas', 'atencion', 'listo', 'precio', 'anio', 'ideal', 'emocion']) expect(porGrupo[g]?.length ?? 0, g).toBeGreaterThanOrEqual(3)
    expect(titulos(ctx(completo)).length).toBeGreaterThanOrEqual(70)
  })
  it('las ventajas salen de los datos, de la más fuerte a la menos, y sin datos no hay ninguna', () => {
    expect(ventajas(ctx({ ...completo, precioAnterior: '12500' })).map((x) => x.titulo).slice(0, 3)).toEqual(['REBAJADO $1.000', 'SOLO 85.000 KM', 'A TODA PRUEBA'])
    const sin = { ...kia, negociable: false, recibeCambio: false }
    expect(ventajas({ ...ctx(sin), beneficios: [] })).toEqual([])
    expect(titulos({ ...ctx(sin), beneficios: [] }).some((x) => x.grupo === 'ventajas' || x.grupo === 'listo')).toBe(false)
    expect(ventajas(ctx({ ...kia, negociable: false })).map((x) => x.titulo)).not.toContain('NEGOCIABLE')
  })
  it(`recomienda ${CANTIDAD_RECOMENDADOS}, de tipos distintos, con su motivo y con la ventaja más fuerte`, () => {
    for (const v of [completo, { ...completo, precioAnterior: '12500' }, { ...kia, kilometraje: '40000' }]) {
      const r = titulos(ctx(v)).filter((x) => x.recomendado)
      expect(r.length).toBe(CANTIDAD_RECOMENDADOS)
      expect(new Set(r.map((x) => x.grupo)).size).toBe(CANTIDAD_RECOMENDADOS)
      const fuerte = ventajas(ctx(v))[0].titulo
      for (const x of r) { expect(x.recomendado, x.id).toMatch(/^\p{Lu}/u); expect(x.texto, x.id).toContain('$11.500') }
      expect(r.filter((x) => x.texto.includes(fuerte) || x.texto.includes('ANTES')).length, fuerte).toBeGreaterThanOrEqual(3)
    }
    // Con rebaja, el primero recomendado muestra el antes y el ahora
    expect(titulos(ctx({ ...completo, precioAnterior: '12500' })).find((x) => x.recomendado)!.texto).toMatch(/\$12\.500/)
  })
})

describe('lo que funciona en Marketplace Ecuador (estudio de publicaciones reales, 2026-12-20)', () => {
  it('«VENDO FLAMANTE» y el modelo con el año al inicio', () => {
    const t = titulos(ctx({ ...kia, recibeCambio: true, negociable: true }))
    expect(t.find((x) => x.id === 'flamante')!.texto).toMatch(/^VENDO FLAMANTE KIA RIO 2016 \$11\.500/)
    expect(t.find((x) => x.id === 'modelo-vendo')!.texto).toMatch(/^KIA RIO 2016 VENDO O CAMBIO 🔄 \$11\.500 PRECIO NEGOCIABLE/)
  })
  it('las ventajas de las notas salen solo si el vendedor las escribió', () => {
    const conNotas = ventajas(ctx({ ...kia, notas: 'Pintura original, nunca chocado, bien conservado, mantenimientos en concesionario y llantas nuevas' })).map((x) => x.titulo)
    expect(conNotas).toEqual(expect.arrayContaining(['PINTURA ORIGINAL', 'CERO CHOQUES', 'BIEN CONSERVADO', 'MANTENIMIENTOS DE CASA', 'LLANTAS NUEVAS']))
    expect(ventajas(ctx({ ...kia, notas: 'con un choque leve, pintura retocada' })).map((x) => x.titulo)).not.toEqual(expect.arrayContaining(['PINTURA ORIGINAL']))
  })
  it('los recomendados muestran el modelo en los primeros 40 caracteres (lo que se ve en la cuadrícula)', () => {
    for (const x of titulos(ctx({ ...kia, aTodaPrueba: true, kilometraje: '60000', matricula: 'Al día 2025' })).filter((y) => y.recomendado)) expect(x.texto.indexOf('KIA RIO'), x.texto).toBeLessThanOrEqual(40)
  })
})

describe('feria de vehículos: publicación general con todos los disponibles', () => {
  const it_ = (nombre: string, motor: string, anio: string, precio: number, extra: Partial<ItemFeria> = {}): ItemFeria => ({ nombre, motor, anio, precio, tipo: 'carro', negociable: true, ...extra })
  const items = [it_('Toyota Hilux', '2.5 L', '2014', 28500, { tipo: 'camioneta' }), it_('Kia Rio', '1.4 L', '2016', 11500, { precioAnterior: 12500 }), it_('Yamaha FZ', '150 cc', '2020', 2300, { tipo: 'moto' })]
  const cf = { items, perfil: { ...perfil, nombre: 'Juan Pérez', horario: 'Todos los días de 08:30 a 17:30' }, beneficios: BENEFICIOS_PREDETERMINADOS, ubicacion: 'Sector El Inca (Norte de Quito)', recibeCambio: true }
  it('títulos de feria: desde el precio más bajo, la zona y el número al final, en 100 caracteres', () => {
    const { titulos: t } = feria(cf)
    expect(t.length).toBeGreaterThanOrEqual(8)
    expect(t[0].texto).toBe('🚗 FERIA DE VEHÍCULOS AL NORTE DE QUITO 🔥 DESDE $2.300 · TODOS NEGOCIABLES 📲 0987.654.321')
    for (const x of t) { expect(x.texto, x.id).toContain('$2.300'); expect(x.texto, x.id).toMatch(/0987\.654\.321$/); expect([...x.texto].length, x.id).toBeLessThanOrEqual(100) }
    expect(t.some((x) => x.texto.includes('CARROS Y MOTOS'))).toBe(true)
  })
  it('descripción: el listado (modelo, motor, año ➜ precio) de menor a mayor y luego el contacto como en las otras plantillas', () => {
    const { descripciones: d } = feria(cf)
    expect(d.map((x) => x.id)).toEqual(['feria-completa', 'feria-remate', 'feria-corta', 'feria-sin-lista'])
    const c = d[0].texto
    expect(c).toContain('📋 ESTOS SON ALGUNOS DE LOS VEHÍCULOS QUE DISPONEMOS AHORA MISMO:\n🏍️ Yamaha FZ 150 cc 2020 ➜ $2.300\n🚗 Kia Rio 1.4L 2016 ➜ $11.500 (antes $12.500)\n🛻 Toyota Hilux 2.5L 2014 ➜ $28.500')
    expect(c).toContain('Escríbeme directo al WhatsApp y te lo envío: 0987.654.321')
    expect(c).toContain('📍 UBICACIÓN: Sector El Inca (Norte de Quito)')
    expect(c).toContain('👨‍💼 ASESOR: JUAN PÉREZ')
    expect(c).toContain('🚫 NO DAMOS FINANCIAMIENTO.')
    for (const x of d) {
      expect(tieneNumeroLimpio(x.texto), x.id).toBe(false)
      // Como todas las descripciones: el teléfono al inicio y al final
      expect(x.texto.split('\n')[0], x.id).toBe('📲 Juan Pérez: 0987.654.321')
      expect(x.texto.split('\n')[1], x.id).toBe('')
      expect(x.texto.trim().split('\n').at(-1), x.id).toMatch(/0987\.654\.321|📍/)
      expect(x.texto.split('0987.654.321').length - 1, x.id).toBeGreaterThanOrEqual(2)
      expect(x.texto, x.id).not.toMatch(/undefined|null|NaN|\n{3,}/)
    }
  })
  it('si alguno es de precio fijo no dice «todos negociables»; sin precio no se lista; muchos: se ofrecen en el catálogo', () => {
    const r = feria({ ...cf, items: [...items, it_('Chevrolet Aveo', '1.6 L', '2012', 0)].map((x, i) => (i === 0 ? { ...x, negociable: false } : x)) })
    expect(r.titulos.map((x) => x.texto).join('\n')).not.toMatch(/NEGOCIABLE/)
    expect(r.descripciones[0].texto).not.toMatch(/negociable|Aveo/i)
    const muchos = feria({ ...cf, items: Array.from({ length: MAX_FERIA + 5 }, (_, i) => it_(`Modelo ${i}`, '', '2015', 5000 + i)) })
    expect(muchos.descripciones[0].texto).toContain('…y 5 vehículos más en el catálogo completo.')
    expect(feria({ ...cf, items: [] }).titulos).toEqual([])
  })
  it('catálogo grande: unos pocos y «muchísimos más», ejemplos de todo el rango de precios, o sin lista (pedido del dueño)', () => {
    const grande = Array.from({ length: 27 }, (_, i) => it_(`Modelo ${i}`, '1.6 L', '2015', 1000 + i * 500))
    const { descripciones: d } = feria({ ...cf, items: grande })
    expect(d.map((x) => x.id)).toEqual(['feria-completa', 'feria-muchos', 'feria-variedad', 'feria-remate', 'feria-corta', 'feria-sin-lista'])
    const muchos = d.find((x) => x.id === 'feria-muchos')!.texto
    expect(muchos).toContain('MÁS DE 20 VEHÍCULOS DESDE $1.000') // 27 → «más de 20»: nunca promete de más
    expect(muchos.match(/➜/g)).toHaveLength(8) // los 8 más económicos
    expect(muchos).toContain('Modelo 0 1.6L 2015 ➜ $1.000')
    expect(muchos).not.toContain('Modelo 8 ')
    expect(muchos).toContain('…¡y muchísimos más vehículos que puedes encontrar con nosotros! 😱')
    expect(muchos).toContain('Escríbeme al WhatsApp y te envío el catálogo completo con fotos y precios: 0987.654.321')
    const variedad = d.find((x) => x.id === 'feria-variedad')!.texto
    expect(variedad).toContain('DE $1.000 A $14.000') // del más barato al más caro
    expect(variedad.match(/➜/g)).toHaveLength(6)
    expect(variedad).toContain('▪️ Modelo 0 1.6L 2015 ➜ $1.000')
    expect(variedad).toContain('▪️ Modelo 26 1.6L 2015 ➜ $14.000')
    const sinLista = d.find((x) => x.id === 'feria-sin-lista')!.texto
    expect(sinLista).not.toContain('➜')
    expect(sinLista).toContain('¡MÁS DE 20 VEHÍCULOS DESDE $1.000!')
    for (const x of d) {
      expect(tieneNumeroLimpio(x.texto), x.id).toBe(false)
      expect(x.texto.split('\n')[0], x.id).toBe('📲 Juan Pérez: 0987.654.321')
      expect(x.texto.split('0987.654.321').length - 1, x.id).toBeGreaterThanOrEqual(2)
      expect(x.texto, x.id).not.toMatch(/undefined|null|NaN|false|\n{3,}/)
    }
    // Con pocos (8 o menos) no se ofrecen «unos pocos»: ya caben todos
    expect(feria({ ...cf, items: grande.slice(0, 8) }).descripciones.map((x) => x.id)).not.toContain('feria-muchos')
    // Motos: en femenino
    const motos = feria({ ...cf, items: grande.map((x) => ({ ...x, tipo: 'moto' as const })) }).descripciones.find((x) => x.id === 'feria-muchos')!.texto
    expect(motos).toContain('ALGUNAS DE LAS MÁS ECONÓMICAS')
    expect(motos).toContain('muchísimos más motos')
  })
  it('carros (con camionetas) y motos van por separado; la feria de motos habla de motos y en femenino', () => {
    expect(deClase(items, 'carros').map((x) => x.nombre)).toEqual(['Toyota Hilux', 'Kia Rio'])
    expect(deClase(items, 'motos').map((x) => x.nombre)).toEqual(['Yamaha FZ'])
    const carros = feria({ ...cf, items: deClase(items, 'carros') })
    expect(carros.titulos.map((x) => x.texto).join('\n')).not.toMatch(/MOTOS|🏍️/)
    expect(carros.titulos.find((x) => x.id === 'feria-llevate')!.texto).toContain('¡LLÉVATE HOY MISMO TU CARRO!')
    const motos = [it_('Yamaha FZ', '150 cc', '2020', 2300, { tipo: 'moto' }), it_('Honda XR', '190 cc', '2021', 2900, { tipo: 'moto' })]
    const m = feria({ ...cf, items: motos })
    const tm = m.titulos.map((x) => x.texto).join('\n')
    expect(m.titulos[0].texto).toBe('🏍️ FERIA DE MOTOS AL NORTE DE QUITO 🔥 DESDE $2.300 · TODOS NEGOCIABLES 📲 0987.654.321')
    expect(tm).toContain('MOTOS DE REMATE')
    expect(tm).toContain('¡LLÉVATE HOY MISMO TU MOTO!')
    expect(tm).toContain('GRAN FERIA DE MOTOS USADAS')
    expect(tm).toContain('MOTOS ECONÓMICAS A BUEN PRECIO')
    expect(tm).toContain('🔥 2 MOTOS DISPONIBLES')
    expect(tm).toContain('VENDO/CAMBIO · FERIA DE MOTOS')
    expect(tm).not.toMatch(/VEHÍCULO|CARRO|🚗|🚘/)
    for (const x of m.titulos) expect([...x.texto].length, x.id).toBeLessThanOrEqual(100)
    const d = m.descripciones.map((x) => x.texto).join('\n')
    expect(d).toContain('🏍️🔥 ¡FERIA DE MOTOS AL NORTE DE QUITO! 🔥🏍️')
    expect(d).toContain('📋 ESTOS SON ALGUNAS DE LAS MOTOS QUE DISPONEMOS AHORA MISMO:\n🏍️ Yamaha FZ 150 cc 2020 ➜ $2.300')
    expect(d).toContain('¡Llévate hoy mismo la tuya!')
    expect(d).toContain('TENEMOS MOTOS COMO LAS SIGUIENTES:')
    expect(d).toContain('Algunas de las motos disponibles hoy:')
    expect(d).not.toMatch(/vehículo|VEHÍCULO/)
  })
})

describe('responder a un cliente según su presupuesto', () => {
  const it_ = (nombre: string, precio: number, tipo: ItemFeria['tipo'] = 'carro', negociable = true): ItemFeria => ({ nombre, motor: '', anio: '2015', precio, tipo, negociable })
  const items = [it_('Chevrolet Aveo', 4200), it_('Kia Rio', 5000), it_('Suzuki Forsa', 3500), it_('Mazda BT-50', 5600, 'camioneta'), it_('Yamaha FZ', 2300, 'moto'), it_('Hyundai Accent', 9000)]
  const c = { items, perfil: { ...perfil, nombre: 'Juan Pérez' }, ubicacion: 'Sector El Inca (Norte de Quito)', recibeCambio: true }
  it('lo que alcanza, del más cercano al presupuesto hacia abajo, y lo que pasa hasta un 15 % aparte', () => {
    const r = respuestaCliente(c, { presupuesto: 5000, tipo: 'todos', nombre: 'MARÍA josé' })
    expect(r.dentro.map((x) => x.nombre)).toEqual(['Kia Rio', 'Chevrolet Aveo', 'Suzuki Forsa', 'Yamaha FZ'])
    expect(r.arriba.map((x) => x.nombre)).toEqual(['Mazda BT-50'])
    expect(r.texto).toMatch(/^¡Hola María! 👋/)
    expect(r.texto).toContain('Con un presupuesto de *$5.000* tengo estas opciones para ti:\n🚗 Kia Rio 2015 ➜ $5.000')
    expect(r.texto).toContain('Un poco más arriba, por si te alcanza:\n🛻 Mazda BT-50 2015 ➜ $5.600')
    expect(r.texto).not.toContain('Hyundai')
    expect(r.texto).toContain('✅ Todos los precios son negociables.')
    expect(r.texto).toContain('🔄 También recibimos tu auto o moto como parte de pago.')
    expect(r.texto).toMatch(/👨‍💼 Juan Pérez · 📲 0987\.654\.321$/)
  })
  it('por tipo; si nada alcanza ofrece lo más cercano; sin presupuesto lista todo de menor a mayor', () => {
    const motos = respuestaCliente(c, { presupuesto: 5000, tipo: 'moto' })
    expect(motos.dentro.map((x) => x.nombre)).toEqual(['Yamaha FZ'])
    expect(motos.texto).toMatch(/^¡Hola! 👋/)
    const poco = respuestaCliente(c, { presupuesto: 1000, tipo: 'carro' })
    expect(poco.dentro).toEqual([]); expect(poco.arriba).toEqual([])
    expect(poco.cercanos.map((x) => x.nombre)).toEqual(['Suzuki Forsa', 'Chevrolet Aveo', 'Kia Rio'])
    expect(poco.texto).toContain('Dentro de *$1.000* no tengo carros ahora mismo. Lo más cercano que tengo:')
    const todo = respuestaCliente(c, { presupuesto: 0, tipo: 'carro' })
    expect(todo.dentro.map((x) => x.precio)).toEqual([3500, 4200, 5000, 9000])
    expect(todo.texto).toContain('Estos son los carros que tengo disponibles:')
    const nada = respuestaCliente({ ...c, items: [] }, { presupuesto: 5000, tipo: 'moto' })
    expect(nada.texto).toContain('Por ahora no tengo motos disponibles')
    expect(nada.texto).not.toContain('negociables')
    for (const r of [motos, poco, todo, nada]) expect(r.texto).not.toMatch(/undefined|null|NaN|\n{3,}/)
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
  const pub = (id: string, v: Partial<Vehiculo>, placa?: string, estado?: 'vendido' | 'reservado') => ({ id, fecha: '', texto: '', vehiculo: { ...VEHICULO_VACIO, ...v }, origenes: {}, titulo: '', descripcion: '', placa, estado })
  it('lista lo que falta, primero lo importante; el catálogo manda sobre la publicación de la misma placa; los reservados y vendidos no cuentan', () => {
    const l = pendientes(
      [pub('a', { marca: 'Kia', modelo: 'Rio', anio: '2016', precio: '9000', kilometraje: '80000', transmision: 'Manual' }), pub('b', { marca: 'Kia' }, 'PBA1234'), pub('c', {}, undefined, 'vendido'), pub('d', {}, undefined, 'reservado')],
      [unidad({ manual: { marca: 'Chevrolet', modelo: 'Aveo', anio: '2012' }, error: 'x' }), unidad({ placa: 'PBA5678', precio: 0, estado: 'reservado' }), unidad({ placa: 'PBA6789', precio: 0, estado: 'vendido' })],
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

// RC-37 (2026-12-21): el catálogo mostraba el texto crudo del SRI y los títulos otra lectura («Break XR» sin el 306)
describe('una sola lectura de los datos oficiales: catálogo, PDF, feria y títulos dicen lo mismo', () => {
  const amt = (...km: number[]) => ({ encontrada: true, vehiculo: {}, revisiones: km.map((x, i) => ({ fecha: `20${15 + i}-05-01`, vence: null, estado: 'APROBADO', centro: null, intento: 1, kilometraje: x, certificado: null, pruebas: 0, defectos: [] })) })
  const oficial = (marca: string, modelo: string, anio = 2010, rubros: unknown[] = []) => ({ placa: 'TST0001', consultado: '2026-12-20T10:00:00.000Z', atm: { encontrada: false },
    sri: { encontrada: true, registrada: 'TST0001', base: { descripcionMarca: marca, descripcionModelo: modelo, anioAuto: anio, ultimoAnioPagado: 2026 }, rubros, pagos: [] } })
  const u = (c: object): Unidad => ({ ...UNIDAD_VACIA, placa: 'TST0001', precio: 5000, agregado: '2026-12-20', ...c }) as unknown as Unidad
  const pub = (x: Unidad) => publicacionDeUnidad(x, [], null, {} as never).vehiculo
  const CASOS: [string, string, string, string][] = [
    ['PEUGEOT', 'BREAK 306 XR 1.6', '306', 'Break XR'], ['PEUGEOT', 'BERLINA 206 XT 5P 1.6', '206', 'Berlina XT'], ['PEUGEOT', '3008 ACT TM 1.6 5P 4X2', '3008', 'ACT'],
    ['CHEVROLET', 'SAIL STD 1.4 4P 4X2 TM', 'Sail', 'STD'], ['MAZDA', 'ALLEGRO SEDAN 1.6', 'Allegro', ''], ['CHEVROLET', 'CORSA 5P A/C 1.4L', 'Corsa', ''],
    ['GREAT WALL', 'WINGLE STEED AC 2.4 CS 4X2 TM', 'Wingle', 'Steed CS'], ['HYUNDAI', 'ACCENT VERNA FL 4DR 1.6', 'Accent', 'Verna FL'], ['FIAT', 'FIORINO FIRE 1.3', 'Fiorino', 'Fire'],
    ['CHEVROLET', 'LUV D-MAX V6 4X2 CD TA', 'Luv D-Max', 'V6 CD'], ['LADA', '115 GL 21150', '115', 'GL 21150'], ['GMC', 'SAFARI M15', 'Safari M15', ''], ['MERCEDES BENZ', 'E 220', 'E 220', ''], ['CITROEN', 'C3 SX 1.4I', 'C3', 'SX'],
  ]
  it.each(CASOS)('%s %s', (marca, desc, modelo, version) => {
    const x = u({ consulta: oficial(marca, desc) }), f = fichaDe(x), v = pub(x)
    expect([f.modelo, f.version]).toEqual([modelo, version])
    expect([v.marca, v.modelo, v.version, v.anio]).toEqual([f.marca, f.modelo, f.version, f.anio])
    expect(itemFeria(x).nombre).toBe([f.marca, modelo, version].filter(Boolean).join(' '))
    expect(nombreCorto(x)).toBe([f.marca, modelo, version, '2010'].filter(Boolean).join(' '))
  })
  it('lo escrito por el vendedor manda en todos, sin repetir palabras, y se le avisa si la fuente dice otra cosa', () => {
    const x = u({ consulta: oficial('PEUGEOT', 'BREAK 306 XR 1.6'), manual: { modelo: '306 Break', anio: '2003' } })
    expect([pub(x).modelo, pub(x).version, pub(x).anio]).toEqual(['306 Break', 'XR', '2003'])
    expect(nombreCorto(x)).toBe('Peugeot 306 Break XR 2003')
    expect(diferenciasDe(x)).toEqual([{ nombre: 'Año', tuyo: '2003', oficial: '2010' }]) // «306 Break» no contradice al 306
  })
  it('gana la versión más completa: «CS» escrito y «Steed CS» oficial → «Steed CS»; una distinta escrita a mano se respeta', () => {
    const c = { consulta: oficial('GREAT WALL', 'WINGLE STEED AC 2.4 CS 4X2 TM') }
    expect([fichaDe(u({ ...c, version: 'CS' })).version, pub(u({ ...c, version: 'CS' })).version]).toEqual(['Steed CS', 'Steed CS'])
    expect([fichaDe(u({ ...c, version: 'Luxury' })).version, pub(u({ ...c, version: 'Luxury' })).version]).toEqual(['Luxury', 'Luxury'])
  })
  it('el cilindraje escrito por el vendedor manda y uno calculado no se lo discute; uno registrado en el SRI sí se avisa', () => {
    const calculado = u({ consulta: oficial('CHEVROLET', 'LUV D-MAX 2.6'), manual: { cilindraje: '3.5' } })
    expect([valorFicha(calculado, 'cilindraje'), pub(calculado).motor, itemFeria(calculado).motor]).toEqual(['3.5 L', '3.5', '3.5 L'])
    expect(diferenciasDe(calculado)).toEqual([])
    const c = oficial('CHEVROLET', 'LUV D-MAX'); Object.assign(c.sri.base, { cilindraje: '2600' })
    expect(diferenciasDe(u({ consulta: c, manual: { cilindraje: '3.5' } }))).toEqual([{ nombre: 'Cilindraje', tuyo: '3.5 L', oficial: '2.6 L' }])
  })
  it('una moto dice «370 cc» en los dos, nunca «370.0»', () => {
    const x = u({ placa: 'TS123T', manual: { cilindraje: '370', carroceria: 'Moto' } })
    expect([pub(x).motor, valorFicha(x, 'cilindraje')]).toEqual(['370 cc', '370 cc'])
  })
  it('un kilometraje oficial que sube y baja no sale en ninguno; uno creíble sale en los dos', () => {
    const malo = u({ consulta: oficial('KIA', 'RIO'), amt: amt(684505, 40236, 942816) }), bueno = u({ consulta: oficial('KIA', 'RIO'), amt: amt(100000, 120000) })
    expect(pub(malo).kilometraje).toBe('')
    expect(fichaDe(malo).datos.map(([k]) => k)).not.toEqual(expect.arrayContaining(['Kilometraje']))
    expect(faltantesDe(malo)).toContain('kilometraje')
    expect(pub(bueno).kilometraje).toBe('120000')
    expect(fichaDe(bueno).datos.find(([k]) => k === 'Kilometraje')?.[1]).toMatch(/120\.000/)
  })
  it('una publicación guardada se pone al día con el SRI; lo del vendedor no se toca y sin respuesta no se inventa', () => {
    const sin = u({ consulta: oficial('KIA', 'RIO') }), v = pub(sin), o = publicacionDeUnidad(sin, [], null, {} as never).origenes
    expect([v.matricula, v.deuda]).toEqual(['Al día 2026', ''])
    const debe = [{ descripcionRubro: 'TASA ANT', valorRubro: 80, codigoTipoDeuda: 'MATRICULA' }]
    const r = conOficial({ ...v, color: 'Rojo' }, { ...o, color: 'manual' }, u({ consulta: oficial('KIA', 'RIO', 2010, debe) }))
    expect([r.v.matricula, r.v.deuda, r.v.color, r.cambio]).toEqual(['', '80.00', 'Rojo', true])
    const dudoso = oficial('KIA', 'RIO'); Object.assign(dudoso.sri, { incompleto: ['rubros'] })
    expect(conOficial(r.v, r.o, u({ consulta: dudoso })).v.deuda).toBe('80.00')
    expect(conOficial(v, o, sin).cambio).toBe(false) // repetirlo no cambia nada
  })
})
