import { precio } from '../dominio/formato'
import { esCatalogoGeneral, nombrePdf } from './pdf'
import { pareceDireccion, whatsappCon } from './marca'
import { describe, expect, it } from 'vitest'
import type { Publicacion } from '../servicios/almacen'
import { VEHICULO_VACIO, vehiculoEsMoto } from '../dominio/tipos'
import { pendientes } from '../dominio/pendientes'
import type { AmtConsulta, RespuestaConsulta } from '../placas/informe'
import { alertasDe, camposDe, candidatosHistorial, diferenciasDe, esMoto, faltantesDe, formatoCilindraje, normalizarUnidad, completarConHistorial, cuentasDe, fuentesDe, listaFuentes, recortarAmt, fichaDe, filtrar, FILTRO_INICIAL, FILTRO_VACIO, itemFeria, leerLista, ordenar, paginasIndice, precioDeTexto, problemaPrecio, razonesDe, recortar, textoWhatsApp, UNIDAD_VACIA, valorFicha, type Unidad } from './inventario'

// Misma forma que /consulta/PLACA (valores inventados)
const consulta = (cambios: Partial<RespuestaConsulta['sri']> = {}): RespuestaConsulta => ({
  placa: 'ABC1234', consultado: '2026-11-28T15:00:00.000Z',
  sri: {
    encontrada: true, registrada: 'ABC1234',
    base: { codigoVehiculo: 1, descripcionMarca: 'CHEVROLET', descripcionModelo: 'CORSA 5P A/C 1.4L', anioAuto: 2002, descripcionPais: 'COLOMBIA', ultimoAnioPagado: 2025 },
    rubros: [
      { codigoRubro: 1, descripcionRubro: 'TASA SPPAT', valorRubro: 41.83, anioDesdePago: 2026, anioHastaPago: 2026 },
      { codigoRubro: 2, descripcionRubro: '1% TRANSFERENCIA DE DOMINIO', valorRubro: 79.8, anioDesdePago: 2025, anioHastaPago: 2026, codigoTipoDeuda: 'TRANSFERENCIA' },
    ],
    pagos: [{ fechaDePago: '2025-02-17 10:00', tipoDeuda: 'MATRICULA', monto: 50 }],
    resumenPagos: { totalPagos: 29, traspasos: 3, primerPago: '2006-01-27', ultimoPago: '2025-02-17' },
    impuestoAmbiental: [],
    ...cambios,
  },
  atm: { encontrada: true, registrada: 'ABC1234', marca: 'CHEVROLET', modelo: 'CORSA 5P A/C 1.', anio: '2002', revisiones: [] },
})
const unidad = (cambios: Partial<Unidad> = {}): Unidad => ({ ...UNIDAD_VACIA, placa: 'ABC1234', precio: 3990, agregado: '2026-11-28', consulta: consulta(), ...cambios })

describe('catálogo: lista de placas con precio', () => {
  it('entiende los formatos habituales y el punto de miles de Ecuador', () => {
    const { filas, malas } = leerLista('MCW0516 -> 3.990\nPXT-716: $3,750\ntst411 3200\nIA123B → 1.250,50\nhola\nABC12 -> 100')
    expect(filas).toEqual([
      { placa: 'MCW0516', precio: 3990 }, { placa: 'PXT716', precio: 3750 }, { placa: 'TST411', precio: 3200 }, { placa: 'IA123B', precio: 1250.5 },
    ])
    expect(malas).toEqual(['hola', 'ABC12 -> 100'])
  })
  it('una placa repetida se queda con el último precio', () => {
    expect(leerLista('ABC1234 -> 3000\nABC-1234 -> 2.900').filas).toEqual([{ placa: 'ABC1234', precio: 2900 }])
  })
  it('precios: miles con punto o coma, centavos con 1 o 2 cifras', () => {
    expect([precioDeTexto('3.990'), precioDeTexto('3,990'), precioDeTexto('12.500'), precioDeTexto('3990,5'), precioDeTexto('1.250,75'), precioDeTexto('')]).toEqual([3990, 3990, 12500, 3990.5, 1250.75, 0])
    expect([precio(3990), precio(1250.5)]).toEqual(['$3.990', '$1.250,50'])
  })
})

describe('catálogo: motos y carros', () => {
  const moto = (cambios: Partial<Unidad> = {}): Unidad => ({ ...UNIDAD_VACIA, placa: 'JQ051K', precio: 2500, agregado: '2026-11-28', ...cambios })
  it('una moto se reconoce por la placa (AB123C), por la clase oficial o por lo que escribió el vendedor', () => {
    expect(esMoto(moto())).toBe(true)
    expect(esMoto(unidad())).toBe(false)
    expect(esMoto(unidad({ manual: { carroceria: 'Scooter' } }))).toBe(true)
    expect(esMoto(moto({ manual: { carroceria: 'Sedán' } }))).toBe(false) // lo escrito manda
    expect(esMoto(unidad({ manual: { carroceria: 'Crossover' } }))).toBe(false) // «cross» de crossover no es moto
  })
  it('a una moto no se le pide transmisión ni combustible: con placa es a gasolina y su caja no se pregunta', () => {
    const m = moto({ manual: { marca: 'Factory Bike', modelo: 'F-370', anio: '2022', cilindraje: '370', carroceria: 'Moto' }, kilometraje: '9000', color: 'Negro' })
    expect(faltantesDe(m)).toEqual([])
    expect(faltantesDe(unidad({ kilometraje: '9000', color: 'Gris' }))).toEqual(expect.arrayContaining(['transmisión', 'combustible'])) // al carro sí
    const datos = new Map(fichaDe(m).datos)
    expect(datos.has('Transmisión')).toBe(false)
    expect(datos.get('Combustible')).toBe('Gasolina')
    const pend = pendientes([], [m], { [m.placa]: 3 })
    expect(pend.flatMap((x) => x.faltan)).not.toContain('transmision')
    expect(vehiculoEsMoto({ carroceria: '', motor: '150 cc' })).toBe(true)
    expect(vehiculoEsMoto({ carroceria: '', motor: '1.6' }, 'PBA1234')).toBe(false)
    expect(vehiculoEsMoto({ carroceria: '', motor: '' }, 'IA123B')).toBe(true)
  })
  it('cilindraje: en motos siempre cc («370» → «370 cc», nunca «370.0 L»); en carros litros, pero 50–599 es cc', () => {
    expect(formatoCilindraje('370', true)).toBe('370 cc')
    expect(formatoCilindraje('0.37', true)).toBe('370 cc')
    expect(formatoCilindraje('370')).toBe('370 cc')
    expect(formatoCilindraje('1.6')).toBe('1.6 L')
    expect(formatoCilindraje('1600')).toBe('1.6 L')
    expect(formatoCilindraje('150cc')).toBe('150 cc')
  })
  it('una moto no tiene puertas ni tracción; su carrocería es el «Tipo»', () => {
    const m = moto({ manual: { cilindraje: '370', puertas: '4', traccion: '4x4', carroceria: 'Enduro' } })
    const f = fichaDe(m)
    expect(f.moto).toBe(true)
    expect(Object.fromEntries(f.datos)).toMatchObject({ Cilindraje: '370 cc', Tipo: 'Enduro' })
    expect(f.datos.map(([k]) => k)).not.toContain('Puertas')
    expect(f.datos.map(([k]) => k)).not.toContain('Tracción')
    expect(camposDe(m).map((c) => c.nombre)).toEqual(['Marca', 'Modelo', 'Año', 'Cilindraje', 'Tipo', 'País de origen'])
  })
  it('el catálogo separa carros y motos (y el PDF sale con lo que se ve)', () => {
    const lista = [unidad(), moto()]
    expect(filtrar(lista, { ...FILTRO_VACIO, tipo: 'motos' }).map((u) => u.placa)).toEqual(['JQ051K'])
    expect(filtrar(lista, { ...FILTRO_VACIO, tipo: 'carros' }).map((u) => u.placa)).toEqual(['ABC1234'])
    expect(filtrar(lista, FILTRO_VACIO)).toHaveLength(2)
    expect(filtrar(lista, FILTRO_INICIAL).map((u) => u.placa)).toEqual(['ABC1234']) // al abrir: solo carros
  })
})

describe('catálogo: ficha, cuentas y razones', () => {
  it('el motor escrito a mano es el que de verdad tiene: manda sobre el nombre oficial y sobre el impuesto, sin avisos en contra', () => {
    const c3 = unidad({ consulta: consulta({ base: { descripcionMarca: 'CITROEN', descripcionModelo: 'C3 SX 1.4I', anioAuto: 2009 }, rubros: [] }), manual: { cilindraje: '1.6' } })
    expect([valorFicha(c3, 'cilindraje'), itemFeria(c3).motor]).toEqual(['1.6 L', '1.6 L'])
    expect(diferenciasDe(c3).filter((d) => /cilindr/i.test(d.nombre))).toEqual([])
  })
  it('ficha técnica con datos del SRI, códigos del modelo en mayúsculas y lo que escribió el vendedor', () => {
    const f = fichaDe(unidad({ kilometraje: '185000', color: 'Rojo' }))
    expect([f.marca, f.modelo, f.anio]).toEqual(['Chevrolet', 'Corsa', '2002'])
    expect(Object.fromEntries(f.datos)).toMatchObject({ Cilindraje: '1.4 L', Kilometraje: '185.000 km', Color: 'Rojo', 'País de origen': 'Colombia', 'Matrícula pagada hasta': '2025' })
    expect(f.datos.every(([, v]) => v)).toBe(true) // sin casillas vacías
  })
  it('si el SRI no dejó consultar los valores pendientes: nunca «sin valores pendientes» (hoja, WhatsApp, razones, filtro)', () => {
    const u = unidad({ consulta: consulta({ rubros: [], incompleto: ['rubros'] }) })
    const c = cuentasDe(u)
    expect(c).toMatchObject({ consultado: true, sinConfirmar: true, pendientes: 0 })
    expect(razonesDe(u, c).join(' ')).not.toMatch(/Sin valores pendientes/)
    expect(textoWhatsApp([u], { telefono: '0987654321' }, 'Tu Primer Carro')).not.toMatch(/sin valores pendientes/)
    expect(filtrar([u], { ...FILTRO_VACIO, sinDeudas: true })).toEqual([])
  })
  it('deudas aparte: total = precio + pendientes; incluidas: total = precio', () => {
    const aparte = cuentasDe(unidad())
    expect(aparte).toMatchObject({ precio: 3990, pendientes: 121.63, totalAlDia: 4111.63, consultado: true })
    expect(aparte.rubros.map((r) => r.nombre)).toEqual(['Tasa SPPAT 2026', '1% Transferencia de Dominio 2025–2026'])
    expect(cuentasDe(unidad({ deudas: 'incluidas' })).totalAlDia).toBe(3990)
    expect(cuentasDe(unidad({ consulta: undefined }))).toMatchObject({ pendientes: 0, totalAlDia: 3990, consultado: false })
  })
  it('razones: primero lo del vendedor, luego solo hechos oficiales', () => {
    const r = razonesDe(unidad({ destacados: '- Llantas nuevas\n\n• Recién afinado', deudas: 'incluidas' }))
    expect(r).toEqual([
      'Llantas nuevas', 'Recién afinado', 'El precio ya incluye los valores pendientes en el SRI ($121,63).',
      'Marca, modelo y año verificados en 2 fuentes oficiales: SRI y ATM.', 'Matrícula pagada hasta 2025.', 'Historial de pagos en el SRI desde 2006.',
    ])
    expect(razonesDe(unidad({ consulta: consulta({ rubros: [] }) }))).toContain('Sin valores pendientes en el SRI.')
  })
  it('recortar quita los pagos (no se muestran y ocupan espacio)', () => {
    const r = recortar(consulta())
    expect(r.sri.pagos).toBeUndefined()
    expect(r.sri.resumenPagos?.totalPagos).toBe(29)
  })
})

describe('catálogo: elegir y enviar', () => {
  const lista = [
    unidad({ placa: 'AAA1111', precio: 2550, consulta: consulta({ base: { descripcionMarca: 'MITSUBISHI', descripcionModelo: 'GALANT', anioAuto: 1995 }, rubros: [] }) }),
    unidad({ placa: 'BBB2222', precio: 3990 }),
    unidad({ placa: 'CCC3333', precio: 4490, estado: 'vendido' }),
  ]
  it('filtra por rango de precio, texto, año y sin deudas; los reservados y vendidos no salen salvo que se pidan', () => {
    expect(filtrar(lista, FILTRO_VACIO).map((u) => u.placa)).toEqual(['AAA1111', 'BBB2222'])
    expect(filtrar(lista, { ...FILTRO_VACIO, desde: '3.000', hasta: '5.000' }).map((u) => u.placa)).toEqual(['BBB2222'])
    expect(filtrar(lista, { ...FILTRO_VACIO, texto: 'galant' }).map((u) => u.placa)).toEqual(['AAA1111'])
    expect(filtrar(lista, { ...FILTRO_VACIO, anioDesde: '2000' }).map((u) => u.placa)).toEqual(['BBB2222'])
    expect(filtrar(lista, { ...FILTRO_VACIO, sinDeudas: true }).map((u) => u.placa)).toEqual(['AAA1111'])
    expect(filtrar(lista, { ...FILTRO_VACIO, verNoDisponibles: true })).toHaveLength(3)
    const reservado = unidad({ placa: 'DDD4444', precio: 3500, estado: 'reservado' })
    expect([filtrar([reservado], FILTRO_VACIO), filtrar([reservado], { ...FILTRO_VACIO, verNoDisponibles: true })].map((l) => l.length)).toEqual([0, 1])
    expect(filtrar([{ ...reservado, estado: 'disponible' }], FILTRO_VACIO)).toHaveLength(1) // se cayó la reserva: vuelve solo
    expect(ordenar(lista, 'precio-desc').map((u) => u.precio)).toEqual([4490, 3990, 2550])
  })
  it('texto para WhatsApp con precios, deudas y contacto', () => {
    const t = textoWhatsApp(lista.slice(0, 2), { telefono: '098 765 4321' }, 'Mi Negocio')
    expect(t).toContain('*MI NEGOCIO*')
    expect(t).toContain('1. Mitsubishi Galant 1995 — *$2.550* · sin valores pendientes')
    expect(t).toContain('2. Chevrolet Corsa 2002 — *$3.990* + $121,63 de valores pendientes en el SRI')
    expect(t).toContain('📞 098 765 4321')
  })
  it('trae del historial solo las publicaciones con placa y precio, sin repetir, ni vendidas ni reservadas', () => {
    const pub = (placa: string, precio: string, estado?: Publicacion['estado']): Publicacion => ({
      id: placa, fecha: '', texto: '', origenes: {}, titulo: '', descripcion: '', placa, estado, vehiculo: { ...VEHICULO_VACIO, precio, kilometraje: '90000', color: 'Gris' },
    })
    const nuevas = candidatosHistorial([pub('ABC1234', '5000'), pub('XYZ9876', '4200'), pub('XYZ9876', '4100'), pub('DEF5555', ''), pub('GHI7777', '3000', 'vendido'), pub('JKL8888', '3000', 'reservado')], [unidad()]).map((c) => c.unidad)
    expect(nuevas.map((u) => [u.placa, u.precio, u.kilometraje, u.color])).toEqual([['XYZ9876', 4200, '90000', 'Gris']])
  })
  it('índice: hasta 10 en la portada y 22 por hoja después', () => {
    expect(paginasIndice(9).map((p) => p.length)).toEqual([9])
    expect(paginasIndice(40).map((p) => p.length)).toEqual([10, 22, 8])
  })
})

// Forma de /amt/PLACA del servidor propio (valores inventados)
const amt = (revs: [string | null, string, number | null][]): AmtConsulta => ({
  encontrada: true, registrada: 'ABC1234',
  vehiculo: { marca: 'CHEVROLET', modelo: 'CORSA', anio: '2002', tipo: 'LIVIANO', subtipo: 'AUTOMOVIL', placaAnterior: null, chasis: null, motor: null },
  revisiones: revs.map(([fecha, estado, km]) => ({ fecha, vence: '2026-12-31', estado, centro: 'CENTRO', intento: 1, kilometraje: km, certificado: null, pruebas: 10,
    defectos: estado === 'CONDICIONAL' ? [{ tipo: 'Visual', elemento: 'PARABRISAS', resultado: 'Grave', defecto: true, valor: null, nota: null }] : [],
    mediciones: [{ tipo: 'Medible', elemento: 'FRENO', resultado: 'OK', defecto: false, valor: '80 %', nota: null }] })),
})

describe('catálogo: AMT Quito (servidor propio) y relación con AutoPublicador', () => {
  it('tres fuentes: la verificación y los textos dicen cuáles respondieron', () => {
    const u = unidad({ amt: amt([['2025-06-10', 'APROBADO', 175729]]) })
    expect(fuentesDe(u)).toEqual(['SRI', 'ATM', 'AMT'])
    expect([listaFuentes(['SRI']), listaFuentes(['SRI', 'ATM', 'AMT'], true)]).toEqual(['SRI', 'el SRI, la ATM y la AMT'])
    expect(razonesDe(u)).toEqual(expect.arrayContaining([
      'Marca, modelo y año verificados en 3 fuentes oficiales: SRI, ATM y AMT.',
      'Kilometraje registrado en la revisión técnica: 175.729 km (10/06/2025).',
    ]))
    expect(textoWhatsApp([u], { telefono: '' }, 'X')).toContain('Datos verificados en el SRI, la ATM y la AMT.')
  })
  it('ficha: kilometraje de la RTV si el vendedor no escribió otro, revisión técnica y tipo de la AMT', () => {
    const d = Object.fromEntries(fichaDe(unidad({ amt: amt([['2025-06-10', 'APROBADO', 175729]]) })).datos)
    expect(d.Kilometraje).toBe('175.729 km (RTV 06/2025)')
    expect(d['Revisión técnica']).toBe('Aprobada · 10/06/2025')
    expect(d.Carrocería).toBe('Automóvil liviano')
    expect(Object.fromEntries(fichaDe(unidad({ kilometraje: '180000', amt: amt([['2025-06-10', 'APROBADO', 175729]]) })).datos).Kilometraje).toBe('180.000 km')
  })
  it('alertas solo para el vendedor: odómetro que bajó, defectos graves, kilometraje escrito menor que el de la RTV', () => {
    const a = alertasDe(unidad({ kilometraje: '100000', amt: amt([['2025-06-10', 'CONDICIONAL', 150000], ['2023-06-01', 'APROBADO', 160000]]) }))
    expect(a).toEqual([
      'El kilometraje bajó de 160.000 km (01/06/2023) a 150.000 km (10/06/2025).',
      'Última revisión técnica «Condicional» con defectos graves: parabrisas.',
      'Escribiste 100.000 km, pero la revisión técnica de 10/06/2025 registró 150.000 km.',
    ])
    expect(alertasDe(unidad())).toEqual([])
  })
  it('actualización diaria del servidor: aviso si la deuda del SRI subió (y no si ya bajó); chasis y motor de la AMT en la ficha', () => {
    // La deuda de la consulta de prueba es 121,63 (SPPAT + transferencia): la misma suma que pendientes_sri() del servidor
    expect(alertasDe(unidad({ deudaAnterior: { total: 41.83, hasta: '2026-12-05' } })))
      .toEqual(['La deuda en el SRI subió de $41,83 a $121,63 (visto el 05/12/2026 en la actualización diaria).'])
    expect(alertasDe(unidad({ deudaAnterior: { total: 200, hasta: '2026-12-05' } }))).toEqual([])
    const a = amt([['2025-06-10', 'APROBADO', 175729]])
    const d = Object.fromEntries(fichaDe(unidad({ amt: { ...a, vehiculo: { ...a.vehiculo!, chasis: '9GA***1234', motor: 'F14***567' } } })).datos)
    expect([d['Chasis (AMT)'], d['Motor n.º (AMT)']]).toEqual(['9GA***1234', 'F14***567'])
    expect(Object.fromEntries(fichaDe(unidad()).datos)['Chasis (AMT)']).toBeUndefined()
  })
  it('vigencia de la RTV, uso promedio por año e historial de revisiones (con fechas reales)', () => {
    const fin = `${new Date().getFullYear()}-12-31`
    const hoy = new Date().toISOString().slice(0, 10)
    const a = amt([[hoy, 'APROBADO', 120000], [`${new Date().getFullYear() - 4}-06-01`, 'APROBADO', 40000]])
    a.revisiones![0].vence = fin
    const u = unidad({ amt: a })
    const d = Object.fromEntries(fichaDe(u).datos)
    expect(d['RTV vigente hasta']).toBe(fin.split('-').reverse().join('/'))
    expect(d['Uso promedio']).toMatch(/^\d{1,2}\.\d{3} km por año$/)
    const r = razonesDe(u)
    expect(r.some((x) => x.startsWith('Revisión técnica vigente hasta el '))).toBe(true)
    expect(r).toContain(`2 revisiones técnicas presentadas en Quito desde ${new Date().getFullYear() - 4}.`)
  })
  it('recortarAmt quita las mediciones (pesan y el catálogo no las usa)', () => {
    expect(recortarAmt(amt([['2025-06-10', 'APROBADO', 1]])).revisiones?.[0]).not.toHaveProperty('mediciones')
  })
  it('completa con el historial de AutoPublicador (misma placa) sin pisar lo escrito en el catálogo', () => {
    const pub: Publicacion = { id: '1', fecha: '', texto: '', origenes: {}, titulo: '', descripcion: '', placa: 'ABC1234',
      vehiculo: { ...VEHICULO_VACIO, kilometraje: '90000', color: 'Gris', transmision: 'Manual' } }
    const u = completarConHistorial(unidad({ color: 'Rojo' }), [pub])
    expect([u.kilometraje, u.color, u.transmision]).toEqual(['90000', 'Rojo', 'Manual'])
    expect(completarConHistorial(unidad(), [{ ...pub, placa: 'OTRA123' }]).kilometraje).toBe('')
  })
})

describe('catálogo: datos incompletos no rompen la pantalla', () => {
  const base = { ...UNIDAD_VACIA, placa: 'PRB0123', precio: 5000, agregado: '2026-11-29T00:00:00Z' }
  it('una consulta sin ATM (o sin SRI) se lee como «no encontrada» en esa fuente', () => {
    const solo = normalizarUnidad({ ...base, consulta: { placa: 'PRB0123', consultado: '2026-11-28T10:00:00Z', sri: { encontrada: true, base: { descripcionMarca: 'KIA', descripcionModelo: 'RIO', anioAuto: 2015 } } } } as unknown as Unidad)
    expect(solo.consulta?.atm).toEqual({ encontrada: false })
    for (const f of [fichaDe, alertasDe, cuentasDe, razonesDe]) expect(() => f(solo)).not.toThrow()
    expect(fichaDe(solo).marca).toBe('Kia')
    const sinSri = normalizarUnidad({ ...base, consulta: { atm: { encontrada: false } } } as unknown as Unidad)
    for (const f of [fichaDe, alertasDe, cuentasDe, razonesDe]) expect(() => f(sinSri)).not.toThrow()
  })
  it('datos dañados se descartan sin tocar lo demás', () => {
    const u = normalizarUnidad({ ...base, consulta: 'dañado', amt: 7, color: 'Azul' } as unknown as Unidad)
    expect(u.consulta).toBeUndefined()
    expect(u.amt).toBeUndefined()
    expect(u.color).toBe('Azul')
    expect(normalizarUnidad({ placa: 'TST4567', precio: 1 } as Unidad).estado).toBe('disponible')
  })
  it('«se les puede decir a los clientes que se vendió» nace en no y solo vale en un vendido', () => {
    const dice = (c: object) => normalizarUnidad({ ...base, ...c } as unknown as Unidad).decirVendido
    expect(UNIDAD_VACIA.decirVendido).toBe(false)
    expect([dice({ estado: 'vendido' }), dice({ estado: 'vendido', decirVendido: undefined }), dice({ estado: 'vendido', decirVendido: 'si' })]).toEqual([false, false, false])
    expect([dice({ estado: 'vendido', decirVendido: true }), dice({ estado: 'reservado', decirVendido: true }), dice({ estado: 'disponible', decirVendido: true })]).toEqual([true, false, false])
  })
})

describe('precio con error de dedo', () => {
  it('letras o montos que no son de un vehículo no sirven; los buenos sí', () => {
    expect(problemaPrecio('4.5OO')).toMatch(/letras/)
    expect(problemaPrecio('4.5')).toMatch(/precio completo/)
    expect(['4.500', '4500', '$ 12.900', '3990,50', ''].map(problemaPrecio)).toEqual(['', '', '', '', ''])
  })
})

describe('lo que recibe el cliente (PDF y lista)', () => {
  it('el nombre del PDF dice para quién es, el negocio y la fecha legible', () => {
    const dia = new Date(2026, 11, 4)
    expect(nombrePdf('Tu Primer Carro', 'Juan Pérez', dia)).toBe('Catalogo para Juan Perez - Tu Primer Carro - 4 dic 2026.pdf')
    expect(nombrePdf('Tu Primer Carro', 'Begoña Núñez', dia)).toBe('Catalogo para Begona Nunez - Tu Primer Carro - 4 dic 2026.pdf') // WhatsApp cambia tildes y eñes por «_»
    expect(nombrePdf('Tu Primer Carro', '  ', dia)).toBe('Catalogo general - Tu Primer Carro - 4 dic 2026.pdf')
    expect(nombrePdf('Tu Primer Carro', 'Ana/Luis: "VIP"?', dia)).toBe('Catalogo para Ana Luis VIP - Tu Primer Carro - 4 dic 2026.pdf')
    for (const g of ['CATÁLOGO COMPLETO', 'catalogo general', 'General', 'todos', 'Catálogo']) expect(esCatalogoGeneral(g)).toBe(true)
    for (const c of ['Juan', 'Carlos Completo Pérez', 'María']) expect(esCatalogoGeneral(c)).toBe(false)
    expect(nombrePdf('Tu Primer Carro', 'CATÁLOGO COMPLETO', dia)).toBe('Catalogo general - Tu Primer Carro - 4 dic 2026.pdf')
  })
  it('el WhatsApp de cada ficha lleva escrito qué vehículo le interesa', () => {
    const c = { whatsapp: 'https://wa.me/593987654321' }
    expect(whatsappCon({ whatsapp: '' }, 'x')).toBeUndefined()
    expect(whatsappCon(c)).toBe(c.whatsapp)
    expect(whatsappCon(c, 'Hola, me interesa')).toBe('https://wa.me/593987654321?text=Hola%2C%20me%20interesa')
  })
  it('la lista para WhatsApp da solo el sector e invita a escribir para agendar', () => {
    const u = [{ ...UNIDAD_VACIA, placa: 'ABC1234', precio: 4500 }]
    expect(textoWhatsApp(u, { telefono: '098 765 4321' }, 'X')).not.toContain('📍')
    const t = textoWhatsApp(u, { telefono: '098 765 4321', ubicacion: 'Sector Norte' }, 'X')
    expect(t).toContain('📍 Sector Norte')
    expect(t).toContain('📞 098 765 4321 · escríbeme para agendar tu visita y prueba de manejo')
  })
  it('avisa si escriben la dirección exacta en vez del sector', () => {
    expect(['El Inca', 'Norte de Quito', 'La Carolina', 'Cumbayá'].map(pareceDireccion)).toEqual([false, false, false, false])
    expect(['Av. Siempre Viva y Calle Falsa', 'Avenida Uno y Dos', 'Calle Los Pinos', 'N45-12 y Las Rosas', 'Pinos E5-30', 'Local #12']
      .map(pareceDireccion)).toEqual([true, true, true, true, true, true])
  })
})
