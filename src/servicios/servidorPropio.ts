// Servidor propio (carpeta /servidor-local, Python): consultas oficiales con la AMT de Quito, catálogo y fotos guardados
// fuera del teléfono y cambios en tiempo real. Si no está configurado, todo funciona igual con el servidor de Cloudflare
// (consultas) y con este navegador (catálogo y fotos). Para migrar solo se cambia aquí la dirección.
import { almacen, guardarJson, guardarTexto, leerJson, leerTexto } from './almacen'

/** Dirección fija del negocio (puerta de Cloudflare: reenvía al teléfono-servidor). */
export const SERVIDOR_PLACAS = 'https://autopublicador-placas.tuprimercarro.workers.dev'

export interface ConfigServidor { url: string; clave: string }
const CLAVE = 'ap.servidor'

export function configServidor(): ConfigServidor | null {
  try {
    const c = leerJson<ConfigServidor | null>(CLAVE, null)
    if (!c?.url) return null
    let url = c.url.replace(/\/+$/, '')
    // La dirección fija cambió de nombre (otro subdominio de Cloudflare): los teléfonos ya conectados se actualizan solos
    if (mismaPuertaConOtroNombre(url)) { url = SERVIDOR_PLACAS; guardarServidor({ url, clave: c.clave ?? '' }) }
    return { url, clave: c.clave ?? '' }
  } catch { return null }
}

/** «https://autopublicador-placas.<otro>.workers.dev» es la misma puerta con el nombre anterior. */
export function mismaPuertaConOtroNombre(url: string): boolean {
  try {
    const guardada = new URL(url).hostname, actual = new URL(SERVIDOR_PLACAS).hostname
    return guardada !== actual && guardada.endsWith('.workers.dev') && guardada.split('.')[0] === actual.split('.')[0]
  } catch { return false }
}

/** Identidad de ESTE dispositivo (al azar, se crea una vez): el servidor anota desde dónde llegó cada cambio o foto.
 *  No es el nombre del vendedor ni una clave. */
export function idDispositivo(): string {
  try {
    let d = leerTexto('ap.dispositivo')
    if (!d) {
      d = globalThis.crypto?.randomUUID?.() ?? Array.from({ length: 32 }, () => Math.floor(Math.random() * 16).toString(16)).join('')
      guardarTexto('ap.dispositivo', d)
    }
    return d
  } catch { return 'sin-almacenamiento' }
}

export function guardarServidor(c: ConfigServidor | null) {
  guardarJson(CLAVE, c?.url ? { url: c.url.trim().replace(/\/+$/, ''), clave: c.clave.trim() } : null)
}

/** Dirección del servidor propio si ESTA página la sirve él (http://IP:8790/AutoPublicador/…); null en GitHub Pages. */
export function servidorDeEstaPagina(): string | null {
  try {
    if (!/^https?:$/.test(location.protocol) || /(^|\.)github\.io$/.test(location.hostname)) return null
    return location.pathname.startsWith('/AutoPublicador/') ? location.origin : null
  } catch { return null }
}

/**
 * Enlace para el equipo (lo muestra `autopublicador estado`): «https://zeuspyec.github.io/AutoPublicador/catalogo/#clave=…»
 * conecta con la dirección fija del negocio (la puerta en Cloudflare: https, IP del servidor oculta, sigue igual aunque
 * el servidor se mude); abierto desde el propio servidor («http://IP:8790/AutoPublicador/…#clave=…») conecta con él.
 * Quien lo abre queda conectado —catálogo y fotos compartidos en tiempo real, consultas con la AMT— sin configurar nada.
 * La clave va después del «#»: el navegador no la envía en las peticiones ni queda en los registros, y se quita de la
 * barra de direcciones apenas se lee. Se llama al cargar cada página.
 */
export function configurarDesdeEnlace(): boolean {
  try {
    const m = /(?:^#|&)clave=([^&]+)/.exec(location.hash)
    const url = servidorDeEstaPagina() ?? SERVIDOR_PLACAS
    if (!m || !url) return false
    guardarServidor({ url, clave: decodeURIComponent(m[1]) })
    const resto = location.hash.replace(/(^#|&)clave=[^&]+/, '').replace(/^#?&/, '#')
    history.replaceState(null, '', location.pathname + location.search + (resto.length > 1 ? resto : ''))
    return true
  } catch { return false }
}

/** Dónde se consultan las placas, en TODAS las apps: el de Ajustes si se puso uno; si no, el del negocio; si no, la
 * dirección fija (`ap.placas.servidor`: solo pruebas). */
export function servidorConsultas(): string {
  return almacen.ajustes().servidorPlacas || configServidor()?.url || leerTexto('ap.placas.servidor') || SERVIDOR_PLACAS
}

/** Cabeceras de TODO pedido al servidor del negocio: la clave y la identidad de este teléfono. */
export const cabecerasServidor = (c: ConfigServidor): Record<string, string> => ({ 'X-Clave': c.clave, 'X-Dispositivo': idDispositivo() })

/** Sin respuesta del servidor (sin señal, túnel caído o tardó demasiado): el mensaje lo entiende el vendedor. Antes salía el
 *  del navegador, «Failed to fetch», y un pedido colgado dejaba el botón en «Revisando…» para siempre (RC-25). */
export const SIN_RESPUESTA = 'No hubo respuesta del servidor del negocio (sin señal o el servidor está reiniciándose). Intenta de nuevo en un momento.'

/** Pide JSON al servidor del negocio. Si responde error lanza un Error con su mensaje (y su respuesta en `.datos`). El tiempo
 *  límite (`ms`, 2 min por omisión: el pase sube fotos) cubre todo el pedido, también leer la respuesta. */
export async function pedirJson<T>(c: ConfigServidor, ruta: string, init: RequestInit = {}, ms = 120000): Promise<T> {
  const corte = new AbortController()
  const reloj = setTimeout(() => corte.abort(), ms)
  try {
    let r: Response
    try {
      r = await fetch(c.url.replace(/\/+$/, '') + ruta, { ...init, signal: corte.signal, headers: { ...cabecerasServidor(c), ...(init.headers as Record<string, string>) } })
    } catch { throw new Error(SIN_RESPUESTA) }
    const j = await r.json().catch((e) => { if (corte.signal.aborted || !(e instanceof SyntaxError)) throw new Error(SIN_RESPUESTA); return null })
    if (!r.ok) throw Object.assign(new Error(j?.error ?? `El servidor respondió ${r.status}`), { datos: j })
    if (!j || typeof j !== 'object') throw new Error(SIN_RESPUESTA) // un «200» sin JSON no es el servidor del negocio (RC-34)
    return j as T
  } finally { clearTimeout(reloj) }
}

/** Cabecera con la clave si la dirección es la del servidor propio (puede exigirla también en las consultas). */
export function clavePara(url: string): Record<string, string> {
  const c = configServidor()
  return c?.clave && url.startsWith(c.url) ? { 'X-Clave': c.clave } : {}
}

/**
 * ¿Las consultas van al servidor del negocio (en Ecuador, con la AMT)? Sí si hay clave del negocio guardada —también
 * cuando se entra por la dirección fija, que es la misma del servidor de la nube— o si se apuntó a otro servidor.
 */
export const usaServidorPropio = () => !!configServidor()?.clave || servidorConsultas() !== SERVIDOR_PLACAS

export interface Salud { ok: boolean; version?: string; capacidades?: string[]; fuentes?: Record<string, { ok: boolean; detalle: string }>; sriDirecto?: boolean; conectados?: number }

/** Comprueba la dirección y la clave: devuelve el estado del servidor o un mensaje claro de qué falló. */
export async function probarServidor(c: ConfigServidor): Promise<{ salud?: Salud; error?: string }> {
  const url = c.url.trim().replace(/\/+$/, '')
  if (!/^https?:\/\//.test(url)) return { error: 'La dirección debe empezar con http:// o https://' }
  if (location.protocol === 'https:' && url.startsWith('http://') && !/^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(url))
    return { error: 'Esta página es segura (https) y el navegador no deja usar un servidor http de la red local. Usa la dirección https del servidor, o abre la app desde el propio servidor (http://…/AutoPublicador/).' }
  try {
    const s = await fetch(`${url}/salud`, { signal: AbortSignal.timeout(8000) })
    const salud = (await s.json()) as Salud
    if (!salud.ok) return { error: 'El servidor respondió con un error.' }
    const cat = await fetch(`${url}/catalogo`, { headers: cabecerasServidor({ ...c, clave: c.clave.trim() }), signal: AbortSignal.timeout(8000) })
    if (cat.status === 401) return { salud, error: 'La clave no es correcta. Pídela a quien administra el servidor del negocio.' }
    if (cat.status === 429) return { salud, error: 'Demasiados intentos con una clave incorrecta. Espera unos minutos.' }
    if (cat.status === 503) return { salud, error: 'El servidor del negocio no está disponible en este momento. Intenta en unos minutos.' }
    // Solo «conectado» si de verdad leyó el catálogo (antes un 404 o un 500 también contaban como conectado)
    if (cat.status === 404) return { salud, error: 'Esa dirección responde, pero no tiene el catálogo del negocio. Revisa la dirección.' }
    if (!cat.ok) return { salud, error: `El servidor del negocio respondió con un error (${cat.status}). Intenta en unos minutos.` }
    return { salud }
  } catch {
    // Chrome pide permiso para que una página de internet use un servidor de este equipo o de la red Wi-Fi
    if (location.protocol === 'https:' && /^http:\/\/(localhost|127\.0\.0\.1)/.test(url))
      return { error: 'No se pudo conectar. Si Chrome preguntó por el «acceso a la red local», toca «Permitir» (o actívalo en el candado junto a la dirección) y vuelve a probar. Revisa también que el servidor esté encendido.' }
    return { error: 'No se pudo conectar. Revisa que el servidor esté encendido y la dirección.' }
  }
}
