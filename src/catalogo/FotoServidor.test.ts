import { describe, expect, it } from 'vitest'
import { distanciaAPantalla, porCercania } from './FotoServidor'

const caja = (top: number, bottom: number, width = 100) => ({ top, bottom, width })
describe('a qué foto le toca el próximo turno', () => {
  it('lo que se ve está a distancia 0; lo demás, a lo que falte por bajar o subir', () => {
    expect(distanciaAPantalla(caja(10, 200), 900)).toBe(0)
    expect(distanciaAPantalla(caja(-50, 20), 900)).toBe(0)
    expect(distanciaAPantalla(caja(1900, 2000), 900)).toBe(1000)
    expect(distanciaAPantalla(caja(-500, -300), 900)).toBe(300)
  })
  it('un recuadro oculto o que ya no existe va al final', () => {
    expect(distanciaAPantalla(caja(0, 0, 0), 900)).toBe(Infinity)
    expect(distanciaAPantalla(undefined, 900)).toBe(Infinity)
  })
  it('primero la más cercana y, a igual distancia, como estaban; cada una se mide una sola vez', () => {
    let medidas = 0
    const orden = (d: number[]) => porCercania(d.map((_, i) => i), (i) => { medidas++; return d[i] })
    expect(orden([500, 0, 0, 200])).toEqual([1, 2, 3, 0])
    expect(orden([Infinity, 30, Infinity])).toEqual([1, 0, 2])
    expect(medidas).toBe(7)
    expect(orden([])).toEqual([])
  })
})
