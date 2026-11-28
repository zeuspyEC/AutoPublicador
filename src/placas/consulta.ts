// Pedidos al servidor de placas (Cloudflare Worker de /servidor), compartidos por la consulta de placas y el catálogo.
import { SERVIDOR_PLACAS } from '../servicios/placa'
import type { AmtConsulta, RespuestaConsulta } from './informe'

/** Servidor de consultas; `ap.placas.servidor` permite probar con uno local (wrangler dev). */
export const servidor = () => { try { return localStorage.getItem('ap.placas.servidor') || SERVIDOR_PLACAS } catch { return SERVIDOR_PLACAS } }

/** Revisión técnica de la AMT (ruta aparte): null si no respondió. */
export async function pedirAmt(placa: string, nuevo: boolean): Promise<AmtConsulta | null> {
  const c = new AbortController()
  const t = setTimeout(() => c.abort(), 60000)
  try {
    const r = await fetch(`${servidor()}/amt/${placa}${nuevo ? '?nuevo=1' : ''}`, { signal: c.signal, headers: { Accept: 'application/json' } })
    const j = r.ok ? await r.json().catch(() => null) : null
    return j?.amt && !j.amt.error ? (j.amt as AmtConsulta) : null
  } catch { return null } finally { clearTimeout(t) }
}

/** SRI + ATM Guayaquil de una placa. Lanza un Error con un mensaje listo para mostrar. */
export async function pedirConsulta(placa: string, nuevo: boolean): Promise<RespuestaConsulta> {
  const c = new AbortController()
  const t = setTimeout(() => c.abort(), 70000)
  try {
    const r = await fetch(`${servidor()}/consulta/${placa}${nuevo ? '?nuevo=1' : ''}`, { signal: c.signal, headers: { Accept: 'application/json' } })
    const j = await r.json().catch(() => null)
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
  .replace(/\b(Sri|Ant|Amt|Atm|Cte|Sppat|Iacv|Rtv|Camv|Cpn|Suv|Usa|Gl|Gt|Xt|Std|Tm|Gls|Lx)\b/g, (m) => m.toUpperCase())
  .replace(/\S*\d\S*/g, (m) => m.toUpperCase()) // códigos con números: «SC1011BG», «5P», «1.4L»
