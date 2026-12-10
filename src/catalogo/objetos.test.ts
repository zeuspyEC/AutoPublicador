import { describe, expect, it } from 'vitest'
import { estiloRecorte, fotoAlTamano, recorteFoto, type Recorte } from './objetos'

const contiene = (r: Recorte, e: { x: number; y: number; w: number; h: number }) =>
  r.x <= e.x + 1e-9 && r.y <= e.y + 1e-9 && r.x + r.w >= e.x + e.w - 1e-9 && r.y + r.h >= e.y + e.h - 1e-9
const dentro = (r: Recorte) => r.x >= -1e-9 && r.y >= -1e-9 && r.x + r.w <= 1 + 1e-9 && r.y + r.h <= 1 + 1e-9

describe('encuadre de las fotos: el vehículo entero y centrado', () => {
  it('sin encuadre, «ninguno» o datos incompletos: la foto centrada de siempre', () => {
    expect(recorteFoto(null, 1600, 1200, 1.4)).toBeNull()
    expect(recorteFoto({ ninguno: true, manual: true }, 1600, 1200, 1.4)).toBeNull()
    expect(recorteFoto({ x: 0.1, y: 0.1, w: 0.5 }, 1600, 1200, 1.4)).toBeNull()
    expect(recorteFoto({ x: 0.1, y: 0.1, w: 0.5, h: 0.5 }, undefined, 1200, 1.4)).toBeNull()
  })

  it('vehículo pequeño abajo a la izquierda (gran angular): se acerca y queda en el centro, entero', () => {
    const e = { x: 0.1, y: 0.55, w: 0.4, h: 0.35 }
    const A = 410 / 290
    const r = recorteFoto(e, 1600, 1200, A)!
    expect(contiene(r, e)).toBe(true)
    expect(dentro(r)).toBe(true)
    expect((r.w * 1600) / (r.h * 1200)).toBeCloseTo(A, 6) // misma proporción que el recuadro
    // Centrado en el vehículo salvo donde el borde de la foto lo impide
    expect(r.x + r.w / 2).toBeCloseTo(Math.max(e.x + e.w / 2, r.w / 2), 6)
    expect(r.w).toBeLessThan(0.8) // se acercó
  })

  it('no acerca más de zoomMax ni por debajo de los píxeles mínimos (no se pixela)', () => {
    const chico = { x: 0.45, y: 0.45, w: 0.05, h: 0.05 }
    expect(recorteFoto(chico, 1600, 1200, 4 / 3)!.w).toBeCloseTo(1 / 2.5, 6)
    expect(recorteFoto(chico, 1600, 1200, 4 / 3, { pxMinimos: 1000 })!.w).toBeCloseTo(1000 / 1600, 6)
  })

  it('vehículo más grande que lo que cabe: el recorte más grande posible, centrado en él y dentro de la foto', () => {
    const e = { x: 0, y: 0.05, w: 1, h: 0.9 }
    const r = recorteFoto(e, 1600, 1200, 2)! // recuadro muy apaisado
    expect(r.w).toBeCloseTo(1, 6)
    expect(dentro(r)).toBe(true)
  })

  it('foto vertical en recuadro apaisado: muestra la zona del vehículo, no el cielo', () => {
    const e = { x: 0.05, y: 0.45, w: 0.9, h: 0.4 }
    const r = recorteFoto(e, 1200, 1600, 410 / 290)!
    expect(contiene(r, e)).toBe(true)
    expect(r.y).toBeGreaterThan(0.2) // se bajó hacia el vehículo
    expect(dentro(r)).toBe(true)
  })

  it('el estilo muestra exactamente el recorte en el recuadro', () => {
    const s = estiloRecorte({ x: 0.25, y: 0.1, w: 0.5, h: 0.5 })
    expect([s.width, s.height, s.left, s.top]).toEqual(['200%', '200%', '-50%', '-20%'])
  })

  it('el tamaño pedido al servidor sigue en múltiplos de 120', () => {
    expect(fotoAlTamano('https://x.dev/fotos/ABC1234/0123456789abcdef0123456789abcdef.jpg', 830)).toMatch(/\?lado=840$/)
    expect(fotoAlTamano('blob:https://x/1', 830)).toBe('blob:https://x/1')
    expect(fotoAlTamano('https://x.dev/fotos/ABC1234/0123456789abcdef0123456789abcdef/marketplace.jpg?v=ab12', 350)).toMatch(/marketplace\.jpg\?v=ab12&lado=360$/)
  })
})
