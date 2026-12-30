import { describe, expect, it } from 'vitest'
import { delGeneral, firmaDe, soloLoQueSeVe, UNIDAD_VACIA, type Unidad } from './inventario'

const u = (placa: string, precio: number, estado?: Unidad['estado'], carroceria?: string): Unidad =>
  ({ ...UNIDAD_VACIA, placa, precio, ...(estado ? { estado } : {}), ...(carroceria ? { manual: { carroceria } } : {}) }) as Unidad

describe('catálogo en PDF para Órbita', () => {
  it('la firma es la del servidor (servidor.py, firma_pdf): placa:precio:estado ordenados', () => {
    expect(firmaDe([u('PBX1234', 4990), u('ABC1234', 2100.4, 'reservado')])).toBe('ABC1234:2100:reservado,PBX1234:4990:disponible')
    expect(firmaDe([])).toBe('')
  })
  it('la huella no cambia con lo que no se ve: cuándo se guardó, los códigos del SRI, la hora de la consulta (sí el día)', () => {
    const con = (consultado: string, codigoRubro: number, valorRubro: number, mas = {}) => JSON.stringify({ ...u('ABC1234', 2100), consulta: { consultado, sri: { rubros: [{ codigoRubro, valorRubro }] } }, ...mas }, soloLoQueSeVe)
    const base = con('2026-12-23T10:00:00.000Z', 1, 40)
    expect(con('2026-12-23T19:30:00.000Z', 99, 40, { actualizado: '2026-12-24', edicion: 7, decirVendido: false, vendidoEl: '2026-12-24T10:00:00.000Z', visita: 'cita', pruebaManejo: 'si', soloContado: 'no', aire: 'funciona', detalles: [{ tipo: 'golpe', texto: 'Parachoques' }] })).toBe(base)
    expect([con('2026-12-24T10:00:00.000Z', 1, 40), con('2026-12-23T10:00:00.000Z', 1, 41), con('2026-12-23T10:00:00.000Z', 1, 40, { color: 'Azul' })].map((x) => x === base)).toEqual([false, false, false])
  })
  it('el general es lo que se ve al abrir el catálogo: solo carros disponibles, por precio', () => {
    const lista = [u('PBX1234', 4990), u('ABC1234', 2100), u('IA123B', 900), u('PCD1234', 1500, 'vendido'), u('PCE1234', 3500, 'reservado'), u('PEF1234', 3000, undefined, 'MOTOCICLETA')]
    expect(delGeneral(lista).map((x) => x.placa)).toEqual(['ABC1234', 'PBX1234'])
    // Lo que no sale en él no cambia su firma: no lo vence (una moto nueva dejaba a Órbita sin catálogo, 2026-12-24)
    const firma = firmaDe(delGeneral(lista))
    expect(firmaDe(delGeneral([...lista.map((x) => (['PBX1234', 'ABC1234'].includes(x.placa) ? x : { ...x, precio: x.precio + 100 })), u('IB123C', 700)]))).toBe(firma)
    expect(firmaDe(delGeneral(lista.map((x) => (x.placa === 'ABC1234' ? { ...x, estado: 'reservado' as const } : x))))).toBe('PBX1234:4990:disponible')
  })
})
