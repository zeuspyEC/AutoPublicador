import { beforeEach, describe, expect, it } from 'vitest'
import trabajador from './index.js'
import { marcaPuerta, olvidarMemo, puerta, secretoValido } from './puerta.js'

const SECRETO = 'secreto-de-prueba-0123456789abcdef'
const TUNEL = 'https://abc-def-123.trycloudflare.com'
const BASE = 'https://puerta.ejemplo.workers.dev'

function kv() {
  const m = new Map()
  return { get: async (k, t) => (m.has(k) ? (t === 'json' ? JSON.parse(m.get(k)) : m.get(k)) : null), put: async (k, v) => { m.set(k, v) }, delete: async (k) => { m.delete(k) } }
}
const pedido = (ruta, init = {}) => new Request(BASE + ruta, init)
const registrar = (env, url = TUNEL, secreto = SECRETO) =>
  puerta(pedido('/_puerta/registro', { method: 'POST', headers: { Authorization: `Bearer ${secreto}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ url }) }), env)

describe('puerta fija', () => {
  let env
  beforeEach(() => { olvidarMemo(); env = { PUERTA: kv(), PUERTA_SECRETO: SECRETO } })

  it('compara el secreto en tiempo constante y rechaza vacíos', () => {
    expect(secretoValido(SECRETO, SECRETO)).toBe(true)
    expect(secretoValido(SECRETO + 'x', SECRETO)).toBe(false)
    expect(secretoValido('', SECRETO)).toBe(false)
    expect(secretoValido(SECRETO, undefined)).toBe(false)
  })

  it('solo el servidor con el secreto se registra, y solo con un túnel permitido', async () => {
    expect((await registrar(env, TUNEL, 'otro')).status).toBe(401)
    expect((await registrar(env, 'https://sitio-malo.com')).status).toBe(400)
    expect((await registrar(env, 'http://abc.trycloudflare.com')).status).toBe(400) // sin cifrar: no
    expect((await registrar(env)).status).toBe(200)
    const responde = async () => new Response('{"ok":true}', { headers: { 'X-AP-Servidor': '1' } })
    const estado = await (await puerta(pedido('/_puerta/estado'), env, responde)).json()
    expect(estado.conectado).toBe(true)
    expect(JSON.stringify(estado)).not.toContain('trycloudflare') // nunca revela la dirección del túnel
    // Registrado pero el túnel no responde: NO se dice «conectado»
    const caido = await (await puerta(pedido('/_puerta/estado'), env, async () => new Response('x', { status: 530 }))).json()
    expect([caido.registrado, caido.conectado]).toEqual([true, false])
  })

  it('reenvía al servidor con la IP real y la marca secreta, sin cabeceras falsificables del cliente', async () => {
    await registrar(env)
    let visto
    const pedir = async (url, init) => { visto = { url, cab: init.headers, metodo: init.method }; return new Response('{"ok":true}', { headers: { 'X-AP-Servidor': '1' } }) }
    const r = await puerta(pedido('/catalogo?x=1', { method: 'PUT', body: '{}', headers: { 'CF-Connecting-IP': '203.0.113.9', 'X-AP-Cliente': '1.2.3.4', 'X-Forwarded-For': '6.6.6.6', 'X-Clave': 'k' } }), env, pedir)
    expect(r.status).toBe(200)
    expect(visto.url).toBe(`${TUNEL}/catalogo?x=1`)
    expect(visto.metodo).toBe('PUT')
    expect(visto.cab.get('X-AP-Puerta')).toBe(await marcaPuerta(SECRETO)) // marca derivada: nunca el secreto de registro
    expect(visto.cab.get('X-AP-Puerta')).not.toBe(SECRETO)
    expect(visto.cab.get('X-AP-Cliente')).toBe('203.0.113.9') // la de Cloudflare, no la que inventó el cliente
    expect(visto.cab.get('X-Forwarded-For')).toBeNull()
    expect(visto.cab.get('X-Clave')).toBe('k')
  })

  it('frena a quien prueba secretos para registrarse', async () => {
    const intento = () => puerta(pedido('/_puerta/registro', { method: 'POST', headers: { Authorization: 'Bearer malo', 'CF-Connecting-IP': '198.51.100.7' }, body: '{}' }), env)
    for (let i = 0; i < 10; i++) expect((await intento()).status).toBe(401)
    expect((await intento()).status).toBe(429)
  })

  it('nunca reenvía rutas que no son de la app (el panel no pasa por aquí)', async () => {
    await registrar(env)
    expect(await puerta(pedido('/api/sesion'), env, async () => new Response('x'))).toBeNull()
  })

  it('servidor caído: el catálogo dice «no disponible» y las consultas de placas siguen en el Worker', async () => {
    await registrar(env)
    const caido = async () => new Response('error 1033', { status: 530 }) // respuesta de Cloudflare, sin la marca del servidor
    expect(await puerta(pedido('/catalogo'), env, caido)).toBe('sin-servidor')
    expect(await puerta(pedido('/consulta/PBA1234'), env, caido)).toBeNull()
    const propio502 = async () => new Response('{"error":"SRI"}', { status: 502, headers: { 'X-AP-Servidor': '1' } })
    expect((await puerta(pedido('/placa/PBA1234'), env, propio502)).status).toBe(502) // error real del servidor: se respeta
  })

  it('el servidor se da de baja y deja de recibir', async () => {
    await registrar(env)
    const baja = await puerta(pedido('/_puerta/registro', { method: 'DELETE', headers: { Authorization: `Bearer ${SECRETO}` } }), env)
    expect(baja.status).toBe(200)
    expect(await puerta(pedido('/catalogo'), env, async () => new Response('x'))).toBe('sin-servidor')
  })

  it('el Worker responde 503 claro (con permiso para la app) cuando el catálogo no tiene servidor', async () => {
    const r = await trabajador.fetch(pedido('/catalogo', { headers: { Origin: 'https://zeuspyec.github.io' } }), env)
    expect(r.status).toBe(503)
    expect(r.headers.get('Access-Control-Allow-Origin')).toBe('https://zeuspyec.github.io')
    expect((await r.json()).error).toMatch(/no está disponible/)
  })
})
