import { beforeEach, describe, expect, it, vi } from 'vitest'
import { SERVIDOR_PLACAS } from './placa'
import { configServidor, guardarServidor, mismaPuertaConOtroNombre, pedirJson, SIN_RESPUESTA } from './servidorPropio'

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

describe('pedirJson: sin respuesta del servidor (RC-25)', () => {
  beforeEach(() => { const m = new Map<string, string>(); vi.stubGlobal('localStorage', { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, x: string) => m.set(k, x), removeItem: (k: string) => m.delete(k) }) })

  // Servidor HTTP real en esta PC: manda las cabeceras y la mitad del JSON, y se queda callado (señal que se cae a medio camino)
  it('respuesta que se queda a medio llegar: termina con un mensaje claro en vez de quedarse esperando para siempre', async () => {
    const { createServer } = await import('node:http')
    const srv = createServer((_q, r) => { r.writeHead(200, { 'Content-Type': 'application/json' }); r.write('{"unidades": [') })
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))
    const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}`
    const inicio = Date.now()
    await expect(pedirJson({ url, clave: 'k' }, '/catalogo/revision', {}, 800)).rejects.toThrow(SIN_RESPUESTA)
    expect(Date.now() - inicio).toBeLessThan(5000)
    srv.closeAllConnections(); srv.close()
  })
  it('sin nadie escuchando (red caída): el mensaje es para el vendedor, no «Failed to fetch»', async () => {
    const { createServer } = await import('node:http')
    const srv = createServer(); await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))
    const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}`
    await new Promise<void>((ok) => srv.close(() => ok())) // el puerto queda cerrado
    await expect(pedirJson({ url, clave: 'k' }, '/catalogo/revision')).rejects.toThrow(SIN_RESPUESTA)
  })
  it('un «200» con una página web (portal del Wi-Fi) no se toma como un sí (RC-34)', async () => {
    const { createServer } = await import('node:http')
    const srv = createServer((_q, r) => { r.writeHead(200, { 'Content-Type': 'text/html' }); r.end('<html>Inicia sesión</html>') })
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))
    const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}`
    await expect(pedirJson({ url, clave: 'k' }, '/catalogo/uso')).rejects.toThrow(SIN_RESPUESTA)
    srv.close()
  })
  it('un error del servidor con su mensaje se sigue mostrando tal cual', async () => {
    const { createServer } = await import('node:http')
    const srv = createServer((_q, r) => { r.writeHead(409, { 'Content-Type': 'application/json' }); r.end('{"error":"Se quitó del catálogo"}') })
    await new Promise<void>((ok) => srv.listen(0, '127.0.0.1', ok))
    const url = `http://127.0.0.1:${(srv.address() as { port: number }).port}`
    await expect(pedirJson({ url, clave: 'k' }, '/catalogo/X')).rejects.toThrow('Se quitó del catálogo')
    srv.close()
  })
})
