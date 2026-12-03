// Pedidos al servidor de placas (Cloudflare Worker de /servidor), compartidos por la consulta de placas y el catálogo.
import { clavePara, servidorConsultas } from '../servicios/servidorPropio'
import type { AmtConsulta, RespuestaConsulta } from './informe'

/** Servidor de consultas: el propio (Python, con la AMT) si está configurado; si no, el de Cloudflare. */
export const servidor = servidorConsultas

/** Revisión técnica de la AMT (ruta aparte): null si no respondió. */
export async function pedirAmt(placa: string, nuevo: boolean): Promise<AmtConsulta | null> {
  const c = new AbortController()
  const t = setTimeout(() => c.abort(), 60000)
  try {
    const url = `${servidor()}/amt/${placa}${nuevo ? '?nuevo=1' : ''}`
    const r = await fetch(url, { signal: c.signal, headers: { Accept: 'application/json', ...clavePara(url) } })
    const j = r.ok ? await r.json().catch(() => null) : null
    return j?.amt && !j.amt.error ? (j.amt as AmtConsulta) : null
  } catch { return null } finally { clearTimeout(t) }
}

/** SRI + ATM Guayaquil de una placa. Lanza un Error con un mensaje listo para mostrar. */
export async function pedirConsulta(placa: string, nuevo: boolean): Promise<RespuestaConsulta> {
  const c = new AbortController()
  const t = setTimeout(() => c.abort(), 70000)
  try {
    const url = `${servidor()}/consulta/${placa}${nuevo ? '?nuevo=1' : ''}`
    const r = await fetch(url, { signal: c.signal, headers: { Accept: 'application/json', ...clavePara(url) } })
    const j = await r.json().catch(() => null)
    if (r.status === 401) throw new Error(clavePara(url)['X-Clave']
      ? 'La clave del negocio guardada en este teléfono ya no es la vigente. Pide al negocio el enlace nuevo (trae la clave) y ábrelo aquí.'
      : 'Las consultas son para el equipo del negocio: abre el enlace con la clave que te pasó el negocio (o escríbela en «Catálogo para clientes» → Servidor del negocio) y vuelve a consultar.')
    if (!r.ok || !j) throw new Error(j?.error ?? `El servidor respondió ${r.status}.`)
    return j as RespuestaConsulta
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw new Error('Las fuentes tardaron demasiado en responder. Intenta otra vez.')
    if (e instanceof TypeError) throw new Error(navigator.onLine ? 'No se pudo conectar con el servidor de consultas. Intenta otra vez.' : 'No tienes conexión a internet.')
    throw e
  } finally { clearTimeout(t) }
}

/** «IMPUESTOS SRI Y TASAS» → «Impuestos SRI y Tasas»; «CORSA 5P A/C 1.4L» → «Corsa 5P A/C 1.4L» (siglas y códigos en mayúsculas). */
export const titulo = (s?: unknown) => String(s ?? '').toLowerCase().replace(/(^|\s|-|\/)(\p{L})/gu, (_, a, b) => a + b.toUpperCase())
  .replace(/(?<=\s)(De|Del|La|Las|Los|Y|E|A|En)(?=\s)/g, (m) => m.toLowerCase())
  .replace(/\b(Sri|Ant|Amt|Atm|Cte|Sppat|Iacv|Rtv|Camv|Cpn|Suv|Usa|Gl|Gt|Xt|Std|Tm|Ta|Cvt|Ac|Gls|Gli|Glx|Lx|Ls|Lt|Sx|Abs|Crdi|Tdi|Vvt|Gps)\b/g, (m) => m.toUpperCase())
  .replace(/\b[b-df-hj-np-tv-z]{2,3}\b/gi, (m) => m.toUpperCase()) // códigos sin vocales: «GN 125», «CX-5», «DR 650»
  .replace(/\S*\d\S*/g, (m) => m.toUpperCase()) // códigos con números: «SC1011BG», «5P», «1.4L»
