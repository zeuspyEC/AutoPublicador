import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AmtConsulta } from '../placas/informe'
import { almacen } from './almacen'
import { guardaConsultas, ponerGuardaConsultas, registrarConsulta, sumarAmt } from './registroPlacas'

const SRI = { registrada: 'PBA1234', rubros: [], pagos: [],
  base: { codigoVehiculo: 1, descripcionMarca: 'KIA', descripcionModelo: 'CERATO LX AC 1.6 4P 4X2 TM', anioAuto: 2014, descripcionPais: 'ECUADOR', ultimoAnioPagado: 2026 } }
const pedir = async (url: string) => (url.includes('/placa/PBA1234') ? new Response(JSON.stringify(SRI)) : new Response('{"error":"x"}', { status: 404 }))
const AMT = {
  encontrada: true, registrada: 'PBA1234',
  vehiculo: { marca: 'KIA', modelo: 'CERATO', anio: '2014', tipo: 'LIVIANO', subtipo: 'AUTOMOVIL 4 TIEMPOS', placaAnterior: null, chasis: 'KN**01', motor: 'G4**12' },
  revisiones: [{ fecha: '2025-06-10', vence: '2025-12-31', estado: 'APROBADO', centro: 'CENTRO A', intento: 1, kilometraje: 98000, certificado: null, pruebas: 20, defectos: [] }],
} as unknown as AmtConsulta

describe('placas consultadas fuera de la app', () => {
  beforeEach(() => { const m = new Map<string, string>(); vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, x: string) => m.set(k, x), removeItem: (k: string) => m.delete(k) }) })

  it('se guardan por defecto en «Placas consultadas» con los datos del SRI', async () => {
    expect(guardaConsultas()).toBe(true)
    expect(await registrarConsulta('PBA1234', null, pedir)).toBe(true)
    const [p] = almacen.placas()
    expect(p.placa).toBe('PBA1234')
    expect(p.resumen).toMatch(/Kia Cerato/i)
    expect(p.resultado.hallazgos.some((h) => h.campo === 'marca')).toBe(true)
  })

  it('apagado en Historial: no se guarda nada', async () => {
    ponerGuardaConsultas(false)
    expect(guardaConsultas()).toBe(false)
    expect(await registrarConsulta('PBA1234', null, pedir)).toBe(false)
    expect(almacen.placas()).toEqual([])
  })

  it('una placa que el SRI no tiene no rompe la consulta ni ensucia el historial', async () => {
    expect(await registrarConsulta('PBB9999', null, pedir)).toBe(false)
    expect(almacen.placas()).toEqual([])
  })

  it('la AMT que llega después se suma una sola vez (kilometraje para aplicar con un toque)', async () => {
    await registrarConsulta('PBA1234', null, pedir)
    expect(sumarAmt('PBA1234', AMT)).toBe(true)
    expect(sumarAmt('PBA1234', AMT)).toBe(true)
    const [p] = almacen.placas()
    expect(p.resultado.hallazgos.filter((h) => h.campo === 'kilometraje')).toHaveLength(1)
    expect(p.resultado.fuentes.filter((f) => /AMT/.test(f.nombre))).toHaveLength(1)
    expect(sumarAmt('XYZ0001', AMT)).toBe(false) // sin guardar antes: no inventa una placa
  })
})
