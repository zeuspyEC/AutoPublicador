import { describe, expect, it } from 'vitest'
import { delGeneral, firmaDe, UNIDAD_VACIA, type Unidad } from './inventario'

const u = (placa: string, precio: number, estado?: Unidad['estado'], carroceria?: string): Unidad =>
  ({ ...UNIDAD_VACIA, placa, precio, ...(estado ? { estado } : {}), ...(carroceria ? { manual: { carroceria } } : {}) }) as Unidad

describe('catálogo en PDF para Órbita', () => {
  it('la firma es la del servidor (servidor.py, firma_pdf): placa:precio:estado ordenados', () => {
    expect(firmaDe([u('PBX1234', 4990), u('ABC1234', 2100.4, 'reservado')])).toBe('ABC1234:2100:reservado,PBX1234:4990:disponible')
    expect(firmaDe([])).toBe('')
  })
  it('el general es el del filtro inicial del catálogo: solo carros, sin vendidos, por precio', () => {
    const lista = [u('PBX1234', 4990), u('ABC1234', 2100), u('IA123B', 900), u('PCD1234', 1500, 'vendido'), u('PEF1234', 3000, undefined, 'MOTOCICLETA')]
    expect(delGeneral(lista).map((x) => x.placa)).toEqual(['ABC1234', 'PBX1234'])
  })
})
