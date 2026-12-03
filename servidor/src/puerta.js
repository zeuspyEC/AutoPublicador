// Puerta fija de AutoPublicador: UNA dirección https para la app y el equipo, sin importar dónde corra el servidor
// (hoy un teléfono; mañana un equipo más grande). El servidor abre un túnel de SALIDA hacia Cloudflare —no abre puertos
// ni deja ver su IP— y se REGISTRA aquí con un secreto; la puerta reenvía las peticiones de la app a ese túnel.
// Migrar = el servidor nuevo se registra y todos lo siguen sin cambiar nada en ningún teléfono.
//
//   POST   /_puerta/registro  Authorization: Bearer <PUERTA_SECRETO>  {"url":"https://xxxx.trycloudflare.com"}
//   DELETE /_puerta/registro  Authorization: Bearer <PUERTA_SECRETO>  (el servidor se da de baja al apagarse)
//   GET    /_puerta/estado    → { ok, conectado, desde }  (nunca revela la dirección del túnel)
//   Rutas de la app           → al servidor registrado, con la IP real del cliente y la marca secreta de la puerta.
//
// Necesita: KV «PUERTA» y el secreto «PUERTA_SECRETO» (wrangler secret put). Opcional: ORIGENES_PUERTA (expresión
// regular de direcciones aceptadas al registrarse; por defecto solo túneles *.trycloudflare.com).

/** Rutas que se reenvían al servidor (nunca el panel de administración: ese no pasa por el túnel). */
export const RUTAS_APP = /^\/(salud$|catalogo(\/|$)|fotos\/|ws$|cambios$|consulta\/|amt\/|placa\/|AutoPublicador(\/|$))/
/** Si el servidor no está, estas las atiende el propio Worker (consultas de placas sin la AMT). */
export const RUTAS_CON_RESPALDO = /^\/(salud$|consulta\/|amt\/|placa\/)/
const ORIGEN_DEFECTO = /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/
const MEMO_MS = 20000

let memo = { valor: null, hasta: 0 }
export const olvidarMemo = () => { memo = { valor: null, hasta: 0 } }

/** Comparación en tiempo constante (no deja adivinar el secreto midiendo cuánto tarda la respuesta). */
export function secretoValido(dado, esperado) {
  if (!dado || !esperado) return false
  const a = new TextEncoder().encode(dado)
  const b = new TextEncoder().encode(esperado)
  let d = a.length ^ b.length
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a[i] ?? 0) ^ (b[i] ?? 0)
  return d === 0
}

/**
 * Marca que la puerta pone en lo que reenvía al servidor. Se DERIVA del secreto (HMAC) en vez de mandar el secreto mismo:
 * si la marca se filtrara (registros del teléfono), no sirve para registrar otro túnel en la puerta.
 */
export async function marcaPuerta(secreto) {
  const llave = await crypto.subtle.importKey('raw', new TextEncoder().encode(secreto), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  const firma = await crypto.subtle.sign('HMAC', llave, new TextEncoder().encode('autopublicador:marca-puerta'))
  return [...new Uint8Array(firma)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

// Freno al registro: 10 intentos fallidos en 10 minutos por IP → espera (por instancia del Worker; el secreto es largo)
const FALLOS = new Map()
function frenado(ip) {
  const ahora = Date.now()
  const l = (FALLOS.get(ip) ?? []).filter((t) => ahora - t < 600000)
  FALLOS.set(ip, l)
  if (FALLOS.size > 5000) FALLOS.clear()
  return l.length >= 10
}

function patron(env) {
  try { return env.ORIGENES_PUERTA ? new RegExp(env.ORIGENES_PUERTA) : ORIGEN_DEFECTO } catch { return ORIGEN_DEFECTO }
}

/** Respuesta JSON de todo el Worker (la puerta y las consultas de index.js). */
export const respuestaJson = (cuerpo, estado = 200, cabeceras = {}) =>
  new Response(JSON.stringify(cuerpo), { status: estado, headers: { 'Content-Type': 'application/json; charset=utf-8', ...cabeceras } })
const simple = (cuerpo, estado = 200, extra = {}) => respuestaJson(cuerpo, estado, { 'Cache-Control': 'no-store', ...extra })

async function origen(env) {
  if (Date.now() < memo.hasta) return memo.valor
  const v = await env.PUERTA.get('origen', 'json')
  memo = { valor: v, hasta: Date.now() + MEMO_MS }
  return v
}

async function registro(request, env) {
  const ip = request.headers.get('CF-Connecting-IP') || '?'
  if (frenado(ip)) return simple({ error: 'Demasiados intentos. Espera unos minutos.' }, 429)
  const dado = (request.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '')
  if (!secretoValido(dado, env.PUERTA_SECRETO)) { FALLOS.get(ip).push(Date.now()); return simple({ error: 'No autorizado' }, 401) }
  if (request.method === 'DELETE') {
    await env.PUERTA.delete('origen')
    memo = { valor: null, hasta: Date.now() + MEMO_MS }
    return simple({ ok: true, conectado: false })
  }
  if (request.method !== 'POST') return simple({ error: 'Método no permitido' }, 405)
  const cuerpo = await request.json().catch(() => null)
  const url = String(cuerpo?.url ?? '').trim().replace(/\/+$/, '')
  if (!patron(env).test(url)) return simple({ error: 'Dirección no permitida' }, 400)
  const valor = { url, desde: new Date().toISOString() }
  await env.PUERTA.put('origen', JSON.stringify(valor))
  memo = { valor, hasta: Date.now() + MEMO_MS }
  return simple({ ok: true, conectado: true })
}

/**
 * Atiende lo que es de la puerta. Devuelve una Response, `null` si la ruta no es suya (o si el servidor no está y la
 * ruta tiene respaldo en el Worker) o `'sin-servidor'` si el servidor no está y la ruta no tiene respaldo.
 */
export async function puerta(request, env, pedir = fetch) {
  if (!env?.PUERTA || !env.PUERTA_SECRETO) return null
  const url = new URL(request.url)
  if (url.pathname === '/_puerta/registro') return registro(request, env)
  if (url.pathname === '/_puerta/estado') {
    // «Conectado» = el servidor RESPONDE por el túnel (trae su marca), no solo que haya una dirección guardada
    const o = await origen(env)
    let conectado = false
    if (o) {
      try {
        const cab = new Headers({ 'X-AP-Puerta': await marcaPuerta(env.PUERTA_SECRETO) })
        const r = await pedir(o.url + '/salud', { headers: cab, signal: AbortSignal.timeout(6000) })
        conectado = r.ok && !!r.headers.get('X-AP-Servidor')
      } catch { conectado = false }
    }
    return simple({ ok: true, registrado: !!o, conectado, desde: o?.desde ?? null }, 200, { 'Access-Control-Allow-Origin': '*' })
  }
  if (!RUTAS_APP.test(url.pathname)) return null
  const o = await origen(env)
  const caido = () => (RUTAS_CON_RESPALDO.test(url.pathname) ? null : 'sin-servidor')
  if (!o) return caido()

  const cab = new Headers(request.headers)
  for (const k of [...cab.keys()]) if (/^(cf-|x-forwarded-|x-real-ip|x-ap-|host$)/i.test(k)) cab.delete(k)
  cab.set('X-AP-Puerta', await marcaPuerta(env.PUERTA_SECRETO))
  const ip = request.headers.get('CF-Connecting-IP')
  if (ip) cab.set('X-AP-Cliente', ip)
  const destino = o.url + url.pathname + url.search
  try {
    // WebSocket (catálogo en tiempo real): Cloudflare enlaza las dos conexiones si se devuelve la respuesta 101 tal cual
    if ((request.headers.get('Upgrade') || '').toLowerCase() === 'websocket') return await pedir(destino, { headers: cab })
    const sinCuerpo = request.method === 'GET' || request.method === 'HEAD'
    const r = await pedir(destino, { method: request.method, headers: cab, body: sinCuerpo ? undefined : await request.arrayBuffer(), redirect: 'manual' })
    // Si el túnel está caído responde Cloudflare (530/502…) sin la marca del servidor: se trata como «no está»
    if (r.status >= 500 && !r.headers.get('X-AP-Servidor')) return caido()
    return r
  } catch {
    return caido()
  }
}
