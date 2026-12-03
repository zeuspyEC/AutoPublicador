import { beforeEach, describe, expect, it, vi } from 'vitest'
import { VEHICULO_VACIO } from './tipos'
import { mismaPlaca, placasConocidas, sugerir } from './sugerencias'
import { almacen, type PlacaConsultada, type Publicacion } from '../servicios/almacen'

const INV = { resumen: '', hallazgos: [], avisos: [], fuentes: [] }
const pl = (placa: string, resumen: string, fecha = '2026-11-01'): PlacaConsultada => ({ placa, resumen, fecha, resultado: INV, ...(resumen ? {} : { sinRespuesta: 'no existe' }) })
const pub = (placa: string, modelo: string): Publicacion => ({ id: placa, placa, fecha: '2026-11-02', texto: '', vehiculo: { ...VEHICULO_VACIO, marca: 'Kia', modelo }, origenes: {}, titulo: '', descripcion: '' })
const K = placasConocidas([pl('PVR052', 'Nissan Sentra 1999'), pl('PCH7215', 'Jeep Patriot 2013'), pl('PCH7999', ''), pl('PCB1234', 'Kia Rio 2015'), pl('HAW0518', 'Vitara 1996')], [pub('ABC1111', 'Rio'), pub('PCH7215', 'Otro')])
const de = (q: string) => sugerir(q, K).map((s) => s.placa)

describe('sugerencias de placa', () => {
  it('se delimita con cada carácter', () => {
    expect(de('')).toEqual([])
    expect(de('p')).toHaveLength(4)
    expect(de('PC')).toEqual(['PCH7215', 'PCB1234', 'PCH7999'])
    expect(de('pch-7')).toEqual(['PCH7215', 'PCH7999'])
    expect(de('PCH72')).toEqual(['PCH7215'])
    expect(de('ZZZ9')).toEqual([])
  })
  it('vehículo a la derecha; vacía la que no tuvo respuesta', () => {
    const [a, b] = sugerir('PCH7', K)
    expect(a).toMatchObject({ vehiculo: 'Jeep Patriot 2013', desde: 0, largo: 4 })
    expect(b.vehiculo).toBe('')
    expect(b.consultada).toBeUndefined()
  })
  it('por fragmento, con cero o sin cero, y con un error de digitación', () => {
    expect(de('518')).toEqual(['HAW0518'])
    expect(de('PVR0052')).toEqual(['PVR052'])
    expect(de('HAW5')).toEqual(['HAW0518'])
    expect(mismaPlaca('PVR052', 'PVR-0052')).toBe(true)
    expect(sugerir('PCH7251', K)).toMatchObject([{ placa: 'PCH7215', tipo: 'parecida' }])
    expect(de('PHC7215')).toEqual(['PCH7215'])
  })
  it('incluye publicaciones guardadas, sin repetir placas', () => {
    expect(sugerir('ABC', K)).toMatchObject([{ vehiculo: 'Kia Rio' }])
    expect(K.filter((c) => c.placa === 'PCH7215')).toHaveLength(1)
  })
})

describe('placas sin respuesta en el historial', () => {
  beforeEach(() => { const m = new Map<string, string>(); vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, x: string) => m.set(k, x) }) })
  it('se guardan vacías, no pisan datos y una respuesta posterior las completa', () => {
    almacen.guardarPlacaSinRespuesta('PBA1234', 'no existe')
    expect(almacen.placas()).toMatchObject([{ placa: 'PBA1234', resumen: '', sinRespuesta: 'no existe' }])
    almacen.guardarPlaca(pl('PBA1234', 'Kia Rio'))
    almacen.guardarPlacaSinRespuesta('PBA1234', 'sin conexión')
    expect(almacen.placas()).toEqual([pl('PBA1234', 'Kia Rio')])
  })
})

describe('placas del equipo (servidor)', () => {
  const eq = [{ placa: 'TST4567', vehiculo: 'Kia Rio 2016', primera: '2026-01-01', ultima: '2026-02-01', veces: 3 }, { placa: 'PCH7999', vehiculo: 'Jeep 2010', primera: '2026-01-01', ultima: '2026-01-02', veces: 1 }]
  const k = placasConocidas([pl('PCH7999', '')], [], eq)
  it('suma las del equipo marcadas como tales y sin duplicar las propias', () => {
    expect(k.map((x) => x.placa).sort()).toEqual(['PCH7999', 'TST4567'])
    expect(k.find((x) => x.placa === 'TST4567')).toMatchObject({ equipo: true, usos: 3, vehiculo: 'Kia Rio 2016' })
    const propia = k.find((x) => x.placa === 'PCH7999')!
    expect([propia.equipo, propia.vehiculo]).toEqual([undefined, 'Jeep 2010']) // la propia sin datos toma el nombre del equipo
  })
  it('aparecen al digitar', () => { expect(sugerir('TST', k)[0].placa).toBe('TST4567') })
})
