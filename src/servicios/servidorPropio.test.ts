import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SERVIDOR_PLACAS } from './placa'
import { configServidor, guardarServidor, mismaPuertaConOtroNombre } from './servidorPropio'

describe('dirección fija con otro nombre', () => {
  beforeEach(() => { const m = new Map<string, string>(); vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, x: string) => m.set(k, x), removeItem: (k: string) => m.delete(k) }) })

  it('reconoce la misma puerta bajo otro subdominio y nada más', () => {
    const otra = SERVIDOR_PLACAS.replace(/\.[a-z0-9-]+\.workers\.dev$/, '.nombre-anterior.workers.dev')
    expect(mismaPuertaConOtroNombre(otra)).toBe(true)
    expect(mismaPuertaConOtroNombre(SERVIDOR_PLACAS)).toBe(false)
    expect(mismaPuertaConOtroNombre('https://otro-worker.nombre-anterior.workers.dev')).toBe(false)
    expect(mismaPuertaConOtroNombre('http://100.76.1.2:8790')).toBe(false)
    expect(mismaPuertaConOtroNombre('no es una dirección')).toBe(false)
  })

  it('un teléfono conectado con el nombre anterior pasa solo al nuevo y conserva su clave', () => {
    guardarServidor({ url: SERVIDOR_PLACAS.replace(/\.[a-z0-9-]+\.workers\.dev$/, '.nombre-anterior.workers.dev'), clave: 'clave-del-negocio' })
    expect(configServidor()).toEqual({ url: SERVIDOR_PLACAS, clave: 'clave-del-negocio' })
    expect(JSON.parse(localStorage.getItem('ap.servidor') ?? '{}').url).toBe(SERVIDOR_PLACAS) // queda guardado
  })

  it('un servidor propio en otra dirección no se toca', () => {
    guardarServidor({ url: 'http://100.76.1.2:8790', clave: 'k' })
    expect(configServidor()).toEqual({ url: 'http://100.76.1.2:8790', clave: 'k' })
  })
})
