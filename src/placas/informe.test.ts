import { describe, expect, it } from 'vitest'
import { amtCerrada, avisosDe, centroRtv, compararFuentes, estadoRtv, investigacionAmt, resumenRtv, tipoAmt, unirInvestigaciones, informeTexto, kilometraje, mismoModelo, nivelDeVerificacion, textoNivel, valoresPendientes, type AmtConsulta, type RespuestaConsulta } from './informe'

// Misma forma que la respuesta real de /consulta/PLACA (valores inventados)
const respuesta = (cambios: Partial<RespuestaConsulta> = {}): RespuestaConsulta => ({
  placa: 'GSD5678', consultado: '2026-11-27T15:00:00.000Z',
  sri: {
    encontrada: true, registrada: 'GSD5678',
    base: { codigoVehiculo: 1, descripcionMarca: 'CHEVROLET', descripcionModelo: 'GRAND VITARA 2.0L 5P STD TM 4X2', anioAuto: 2012, descripcionPais: 'JAPON', ultimoAnioPagado: 2025, estadoExoneracion: 'NO' },
    rubros: [
      { codigoRubro: 7, descripcionRubro: 'TASA SPPAT', valorRubro: 57.49, anioDesdePago: 2026, anioHastaPago: 2026, codigoTipoDeuda: 'MATRICULA' },
      { codigoRubro: 8, descripcionRubro: 'TRANSFERENCIA DE DOMINIO', valorRubro: 120, anioHastaPago: 2026, codigoTipoDeuda: 'TRANSFERENCIA' },
      { codigoRubro: 9, descripcionRubro: 'PAGADO', valorRubro: 0 },
    ],
    componentes: [{ codigoRubro: 7, componentes: [{ codigoComponente: 'RECARGO', anioFiscal: 2026, valorComponente: 27.23 }, { codigoComponente: 'TASA', anioFiscal: 2026, valorComponente: 30.26 }] }],
    pagos: [{ fechaDePago: '2025-03-08 09:55', tipoDeuda: 'PAGO DEL VALOR DE LA MATRÍCULA', monto: 66.41 }],
    resumenPagos: { totalPagos: 5, traspasos: 1, ultimoTraspaso: '2024-09-23', primerPago: '2022-10-13', ultimoPago: '2025-03-08' },
    impuestoAmbiental: [],
  },
  atm: { encontrada: true, registrada: 'GSD5678', marca: 'CHEVROLET', modelo: 'GRAND VITARA 2.', anio: '2012', revisiones: [{ observacion: 'RENOVACIÓN DE MATRÍCULA', fecha: '2025-08-21', estado: 'APROBADO', revision: 1 }] },
  ...cambios,
})

describe('consulta de placas: verificación cruzada SRI ↔ ATM', () => {
  it('el modelo cortado de ATM coincide con el completo del SRI, pero no uno distinto', () => {
    expect(mismoModelo('GRAND VITARA 2.0L 5P STD TM 4X2', 'GRAND VITARA 2.')).toBe(true)
    expect(mismoModelo('X-TRAIL SENSE CVT AC 2.5', 'X-TRAIL SENSE C')).toBe(true)
    expect(mismoModelo('F-370', 'F-370')).toBe(true)
    expect(mismoModelo('AVEO FAMILY', 'SAIL LS')).toBe(false)
    expect(mismoModelo('', 'SAIL')).toBe(false)
  })
  it('todo coincide → verificada', () => {
    const r = respuesta()
    expect(compararFuentes(r).map((c) => c.estado)).toEqual(['coincide', 'coincide', 'coincide'])
    expect(nivelDeVerificacion(r)).toBe('verificada')
  })
  it('un año distinto → revisar; una sola fuente → una-fuente; ninguna → no-encontrada', () => {
    expect(nivelDeVerificacion(respuesta({ atm: { ...respuesta().atm, anio: '2013' } }))).toBe('revisar')
    const soloAtm = respuesta({ sri: { encontrada: false, error: 'El SRI no tiene registrada la placa GSD5678.' } })
    expect(nivelDeVerificacion(soloAtm)).toBe('una-fuente')
    expect(compararFuentes(soloAtm).map((c) => c.estado)).toEqual(['una-fuente', 'una-fuente', 'una-fuente'])
    expect(nivelDeVerificacion(respuesta({ sri: { encontrada: false }, atm: { encontrada: false } }))).toBe('no-encontrada')
  })
})

describe('consulta de placas: valores e informe', () => {
  it('separa la matrícula del traspaso y suma los recargos', () => {
    expect(valoresPendientes(respuesta().sri)).toMatchObject({ matricula: 57.49, traspaso: 120, recargos: 27.23, total: 177.49 })
  })
  it('el informe en texto trae la verificación, los valores y las fuentes', () => {
    const t = informeTexto(respuesta())
    expect(t).toContain('INFORME DE PLACA GSD5678')
    expect(t).toContain('Verificación: Datos verificados en 2 fuentes oficiales')
    expect(t).toContain('Valores pendientes en el SRI: $177,49')
    expect(t).toContain('Traspasos de dominio: 1 (último 23/09/2024)')
    expect(t).toContain('Revisión técnica ATM: 1 registro(s), la última el 21/08/2025 (APROBADO)')
    expect(t).toContain('Fuentes: SRI')
  })
  it('si no hay deuda lo dice, y sin SRI usa los datos de ATM', () => {
    const r = respuesta({ sri: { ...respuesta().sri, rubros: [] } })
    expect(informeTexto(r)).toContain('Sin valores pendientes en el SRI')
    const t = informeTexto(respuesta({ sri: { encontrada: false } }))
    expect(t).toContain('Marca: CHEVROLET')
    expect(t).not.toContain('valores pendientes')
  })
})

// Forma real de /amt/PLACA (valores inventados)
const amt = (revisiones: AmtConsulta['revisiones'], cambios: Partial<NonNullable<AmtConsulta['vehiculo']>> = {}): AmtConsulta => ({
  encontrada: true, registrada: 'GSD5678',
  vehiculo: { marca: 'CHEVROLET', modelo: 'GRAND VITARA 2.0L 5P STD TM 4X2', anio: '2012', tipo: 'LIVIANO', subtipo: 'AUTOMOVIL 4 TIEMPOS', placaAnterior: null, chasis: 'JN**43', motor: 'QR**6L', ...cambios },
  revisiones,
})
const rev = (fecha: string | null, estado: string, km: number | null, defectos: { elemento: string; resultado: string }[] = []) => ({
  fecha, vence: `${(fecha ?? '2024').slice(0, 4)}-12-31`, estado, centro: 'CENTRO A', intento: 1, kilometraje: km, certificado: null, pruebas: 20,
  defectos: defectos.map((d) => ({ tipo: 'Visual', valor: null, nota: null, defecto: true, ...d })),
})

describe('consulta de placas: AMT Quito (tercera fuente, kilometraje y revisiones)', () => {
  it('tres fuentes que coinciden → verificada en 3; una que difiere → revisar', () => {
    const r = respuesta({ amt: amt([]) })
    expect(nivelDeVerificacion(r)).toBe('verificada')
    expect(textoNivel(r).titulo).toBe('Datos verificados en 3 fuentes oficiales')
    expect(textoNivel(r).texto).toBe('Marca, modelo y año coinciden entre SRI, ATM y AMT.')
    const distinta = respuesta({ amt: amt([], { anio: '2014' }) })
    expect(nivelDeVerificacion(distinta)).toBe('revisar')
    expect(compararFuentes(distinta).find((c) => c.dato === 'Año')).toEqual({ dato: 'Año', valores: { sri: '2012', atm: '2012', amt: '2014' }, estado: 'difiere' })
  })
  it('ordena el odómetro, calcula el promedio por año y detecta un retroceso', () => {
    const k = kilometraje(amt([rev('2025-06-10', 'APROBADO', 150000), rev(null, 'NO SE PRESENTÓ', null), rev('2023-06-01', 'APROBADO', 160000), rev('2021-06-01', 'APROBADO', 120000)]))
    expect(k.lecturas.map((l) => l.km)).toEqual([120000, 160000, 150000])
    expect(k.retrocesos).toEqual([{ antes: { fecha: '2023-06-01', km: 160000 }, despues: { fecha: '2025-06-10', km: 150000 } }])
    expect(k.ultima).toEqual({ fecha: '2025-06-10', km: 150000 })
    expect(k.porAnio).toBe(7454) // 30.000 km en 4,02 años
    expect(kilometraje(undefined).lecturas).toEqual([])
  })
  it('avisa si no se presentó a la última revisión y si la última quedó condicional con defectos graves', () => {
    expect(avisosDe(respuesta({ amt: amt([rev(null, 'NO SE PRESENTÓ', null), rev('2024-05-01', 'APROBADO', 1000)]) }))
      .some((a) => a.includes('NO se presentó a la revisión técnica que vencía el 31/12/2024'))).toBe(true)
    const cond = avisosDe(respuesta({ amt: amt([rev('2025-05-01', 'CONDICIONAL', 1000, [{ elemento: 'PARABRISAS', resultado: 'Peligroso' }, { elemento: 'LUZ', resultado: 'Moderado' }])]) }))
    expect(cond.some((a) => a.includes('«Condicional» con 1 defecto(s) grave(s): parabrisas'))).toBe(true)
  })
  it('el informe incluye la revisión de la AMT, el kilometraje y el retroceso', () => {
    const t = informeTexto(respuesta({ amt: amt([rev('2025-06-10', 'APROBADO', 150000), rev('2023-06-01', 'APROBADO', 160000)]) }))
    expect(t).toContain('Tipo (AMT): Automóvil liviano · motor de 4 tiempos')
    expect(t).toContain('Revisión técnica AMT Quito: 2 presentada(s) desde 2023, la última el 10/06/2025 (Aprobada)')
    expect(t).toMatch(/Kilometraje registrado: 150.000 km \(10\/06\/2025\)/)
    expect(t).toContain('⚠ El kilometraje bajó de 160.000 km')
    expect(t).toContain('AMT Quito (web.amt.gob.ec)')
  })
})

describe('consulta de placas: revisión técnica con buen formato', () => {
  it('estados en femenino y con mayúscula inicial; tipo y centro legibles', () => {
    expect(['APROBADO', 'NO SE PRESENTÓ', 'EXONERADO', 'CONDICIONAL', 'RECHAZADO'].map(estadoRtv)).toEqual(['Aprobada', 'No se presentó', 'Exonerada', 'Condicional', 'Rechazada'])
    expect(tipoAmt('LIVIANO', 'AUTOMOVIL 4 TIEMPOS')).toEqual({ clase: 'Automóvil liviano', motor: '4 tiempos' })
    expect(tipoAmt('PESADO', 'CAMION')).toEqual({ clase: 'Camión pesado', motor: '' })
    expect(centroRtv('CENTRO LIV.SAN ISIDRO DEL INCA')).toBe('Centro Liv. San Isidro del Inca')
    expect(centroRtv('MATRICULACION BICENTENARIO LIV')).toBe('Matriculación Bicentenario Liv')
    expect(centroRtv('CENTRO LIVIANOS VIA CHILLOS')).toBe('Centro Livianos Vía Chillos')
  })
  it('resumen: vigente hasta el fin del período, o pendiente si no se presentó', () => {
    const hoy = new Date('2025-11-28T12:00:00')
    const r = resumenRtv(amt([rev('2025-06-10', 'APROBADO', 150000), rev(null, 'NO SE PRESENTÓ', null), rev('2023-06-01', 'APROBADO', 160000)]), hoy)
    expect(r).toMatchObject({ presentadas: 2, noPresentadas: 1, desde: '2023', vigenteHasta: '2025-12-31', pendiente: null })
    expect(r?.ultima).toMatchObject({ fecha: '2025-06-10', estado: 'Aprobada', centro: 'Centro A' })
    const p = resumenRtv(amt([rev(null, 'NO SE PRESENTÓ', null), rev('2024-05-01', 'APROBADO', 1000)]), hoy)
    expect(p).toMatchObject({ vigenteHasta: null, pendiente: { vence: '2024-12-31' } })
    expect(resumenRtv(undefined)).toBeNull()
  })
  it('RC-24: el período en curso sin presentar NO es «no se presentó» antes de que termine su plazo', () => {
    // Captura del dueño (2026-12-16): moto con la RTV de 2026 sin presentar; la AMT ya la lista con «NO SE PRESENTÓ»
    const enCurso = { ...rev(null, 'NO SE PRESENTÓ', null), vence: '2026-12-31' }
    const diciembre = new Date('2026-12-16T17:04:00'), enero = new Date('2027-01-01T08:00:00')
    expect(resumenRtv(amt([enCurso]), diciembre)).toMatchObject({ pendiente: null, porPresentar: { vence: '2026-12-31' }, noPresentadas: 0, presentadas: 0 })
    expect(resumenRtv(amt([enCurso]), new Date('2026-12-31T23:00:00'))).toMatchObject({ pendiente: null, porPresentar: { vence: '2026-12-31' } }) // último día: aún a tiempo
    expect(resumenRtv(amt([enCurso]), enero)).toMatchObject({ pendiente: { vence: '2026-12-31' }, porPresentar: null, noPresentadas: 1 })
    // En curso sin presentar y la del período anterior TAMPOCO se presentó: lo pendiente es la anterior
    const anterior = { ...rev(null, 'NO SE PRESENTÓ', null), vence: '2025-12-31' }
    expect(resumenRtv(amt([enCurso, anterior, rev('2024-05-01', 'APROBADO', 1000)]), diciembre)).toMatchObject({ pendiente: { vence: '2025-12-31' }, porPresentar: { vence: '2026-12-31' }, noPresentadas: 1, presentadas: 1 })
    // En curso sin presentar y la anterior aprobada: nada pendiente (vencida, pero presentada)
    expect(resumenRtv(amt([enCurso, { ...rev('2025-06-01', 'APROBADO', 900), vence: '2025-12-31' }]), diciembre)).toMatchObject({ pendiente: null, vigenteHasta: null, porPresentar: { vence: '2026-12-31' } })
    // Los avisos de la consulta y el informe usan la misma regla: sin aviso falso (hoy real: el plazo de 2099 no ha terminado)
    const futuro = { ...rev(null, 'NO SE PRESENTÓ', null), vence: '2099-12-31' }
    expect(avisosDe(respuesta({ amt: amt([futuro]) })).some((a) => /no se presentó/i.test(a))).toBe(false)
    expect(informeTexto(respuesta({ amt: amt([futuro]) }))).toContain('Revisión técnica por presentar: el plazo de este período va hasta el 31/12/2099')
  })
})

describe('AutoPublicador: la AMT como hallazgos de la placa', () => {
  it('kilometraje aplicable (solo dígitos) y el resto informativo, con su fuente', () => {
    const i = investigacionAmt(amt([rev('2025-06-10', 'APROBADO', 150000), rev('2021-06-01', 'APROBADO', 110000)]))!
    const km = i.hallazgos.find((h) => h.campo === 'kilometraje')
    expect(km).toMatchObject({ etiqueta: 'Kilometraje en la revisión técnica del 10/06/2025', valor: '150.000 km', opciones: ['150000'] })
    expect(i.hallazgos.map((h) => h.etiqueta)).toEqual(['Kilometraje en la revisión técnica del 10/06/2025', 'Revisión técnica (Quito)', 'Uso promedio', 'Tipo (AMT)', 'Revisiones técnicas en Quito'])
    expect(i.hallazgos.find((h) => h.etiqueta === 'Revisión técnica (Quito)')?.valor).toMatch(/^Aprobada el 10\/06\/2025/)
    expect(i.fuentes[0].nombre).toBe('AMT Quito · revisión técnica vehicular')
    expect(investigacionAmt(undefined)).toBeNull()
  })
  it('si el odómetro bajó, el kilometraje NO se ofrece para aplicar y hay aviso', () => {
    const i = investigacionAmt(amt([rev('2025-06-10', 'APROBADO', 100000), rev('2023-06-01', 'APROBADO', 160000)]))!
    expect(i.hallazgos.find((h) => h.etiqueta.startsWith('Kilometraje'))?.campo).toBeNull()
    expect(i.avisos[0]).toContain('El kilometraje bajó de 160.000 km')
  })
  it('se une al resultado del SRI sin perder nada', () => {
    const sri = { resumen: 'x', hallazgos: [{ campo: 'marca' as const, etiqueta: 'Marca', valor: 'Kia', fuente: { nombre: 'SRI', url: '' } }], avisos: ['a'], fuentes: [{ nombre: 'SRI', url: '' }] }
    const todo = unirInvestigaciones(sri, investigacionAmt(amt([rev('2025-06-10', 'APROBADO', 1000)])))
    expect([todo.hallazgos.length > 1, todo.avisos[0], todo.fuentes.length]).toEqual([true, 'a', 2])
    expect(unirInvestigaciones(sri, null)).toBe(sri)
  })
})

describe('nombres oficiales legibles', () => {
  it('los códigos de modelo quedan en mayúsculas (con números o sin vocales); las palabras, con mayúscula inicial', async () => {
    const { titulo } = await import('./consulta')
    expect(titulo('GN 125')).toBe('GN 125')
    expect(titulo('SUZUKI')).toBe('Suzuki')
    expect(titulo('AVEO FAMILY')).toBe('Aveo Family')
    expect(titulo('CORSA 5P A/C 1.4L')).toBe('Corsa 5P A/C 1.4L')
    expect(titulo('REPUBLICA DE CHINA')).toBe('Republica de China')
  })
})

describe('horario de la AMT (AUD-38): lunes a viernes de 7:00 a 22:00, hora de Ecuador', () => {
  // Las horas se escriben en Ecuador (−05:00) para que la prueba no dependa del huso de la computadora
  const en = (iso: string) => new Date(`${iso}-05:00`)
  it('abierta en horario hábil', () => {
    expect(amtCerrada(en('2026-12-21T07:00:00'))).toBeNull() // lunes
    expect(amtCerrada(en('2026-12-25T21:59:00'))).toBeNull() // viernes
  })
  it('cerrada: dice cuándo vuelve a abrir', () => {
    expect(amtCerrada(en('2026-12-21T06:59:00'))).toBe('hoy a las 7:00') // lunes de madrugada
    expect(amtCerrada(en('2026-12-22T22:00:00'))).toBe('mañana a las 7:00') // martes en la noche
    expect(amtCerrada(en('2026-12-25T22:30:00'))).toBe('el lunes a las 7:00') // viernes en la noche
    expect(amtCerrada(en('2026-12-26T12:00:00'))).toBe('el lunes a las 7:00') // sábado
    expect(amtCerrada(en('2026-12-27T23:00:00'))).toBe('el lunes a las 7:00') // domingo
  })
})
