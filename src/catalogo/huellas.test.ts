import { describe, expect, it } from 'vitest'
import { distanciaHuellas, UMBRAL_PARECIDA } from './huellas'
import { placaCanonica } from '../servicios/placa'

describe('huellas y placas para no duplicar', () => {
  it('distancia entre huellas visuales (bits distintos de 64)', () => {
    expect(distanciaHuellas('0000000000000000', '0000000000000000')).toBe(0)
    expect(distanciaHuellas('0000000000000000', '0000000000000003')).toBe(2)
    expect(distanciaHuellas('ffffffffffffffff', '0000000000000000')).toBe(64)
    expect(distanciaHuellas('zz', '00')).toBe(64) // dato dañado: nunca se toma como «parecida»
    expect(UMBRAL_PARECIDA).toBe(4) // igual que UMBRAL_PARECIDA en servidor.py
  })
  it('placas antiguas de 3 números se reconocen con su 0, sin tocar las demás', () => {
    expect(placaCanonica('PRB123')).toBe('PRB0123')
    expect(placaCanonica('PRB0123')).toBe('PRB0123')
    expect(placaCanonica('IA123B')).toBe('IA123B') // moto
    expect(placaCanonica('TST411')).toBe('TST0411')
  })
})
