// Toda placa consultada queda en el historial de AutoPublicador («Placas consultadas»), aunque se haya consultado
// solo por consultar en la página «Consulta de placas» o en el catálogo: así se puede abrir después para crear o
// corregir la publicación sin volver a consultar. Se puede apagar en Historial (activado por defecto).
import type { AmtConsulta } from '../placas/informe'
import { investigacionAmt, unirInvestigaciones } from '../placas/informe'
import { almacen } from './almacen'
import type { Investigacion } from './investigador'
import { consultarSri, interpretarSri, resumenDePlaca } from './placa'
import { servidorConsultas } from './servidorPropio'

type Pedir = (url: string, init?: RequestInit) => Promise<Response>
const CLAVE = 'ap.placas.guardarConsultas'

/** ¿Se guardan en el historial las placas consultadas fuera de la app (consulta de placas y catálogo)? Sí por defecto. */
export function guardaConsultas(): boolean {
  try { return localStorage.getItem(CLAVE) !== '0' } catch { return true }
}

export function ponerGuardaConsultas(si: boolean) {
  try { localStorage.setItem(CLAVE, si ? '1' : '0') } catch { /* sin almacenamiento */ }
}

/**
 * Guarda la placa en «Placas consultadas» con los datos del SRI (el mismo formato que usa la app al generar), más la
 * revisión técnica de la AMT si llegó. Devuelve true si quedó guardada. Nunca lanza: guardar no debe romper la consulta.
 * El servidor de consultas guarda la respuesta en caché, así que pedirla otra vez aquí no vuelve a ir al SRI.
 */
export async function registrarConsulta(placa: string, amt?: AmtConsulta | null, pedir: Pedir = fetch): Promise<boolean> {
  if (!guardaConsultas()) return false
  try {
    const c = await consultarSri(placa, pedir, 15000, servidorConsultas())
    const sri = interpretarSri(placa, c.base, c.rubros, c.pagos, c.registrada || placa,
      { componentes: c.componentes, detallesPago: c.detallesPago, resumenPagos: c.resumenPagos, impuestoAmbiental: c.impuestoAmbiental, incompleto: c.incompleto })
    guardar(placa, unirInvestigaciones(sri, investigacionAmt(amt)))
    return true
  } catch {
    return false
  }
}

/** La AMT llega después del SRI: se suma a la placa ya guardada sin repetirla (si no está guardada, no hace nada). */
export function sumarAmt(placa: string, amt?: AmtConsulta | null): boolean {
  const a = investigacionAmt(amt)
  const previa = almacen.placas().find((p) => p.placa === placa && !p.sinRespuesta)
  if (!a || !previa || !guardaConsultas()) return false
  const deAmt = new Set(a.fuentes.map((f) => f.nombre))
  const r = previa.resultado
  const base: Investigacion = { ...r, hallazgos: r.hallazgos.filter((h) => !deAmt.has(h.fuente.nombre)),
    avisos: r.avisos.filter((x) => !a.avisos.includes(x)), fuentes: r.fuentes.filter((f) => !deAmt.has(f.nombre)) }
  guardar(placa, unirInvestigaciones(base, a))
  return true
}

function guardar(placa: string, r: Investigacion) {
  almacen.guardarPlaca({ placa, fecha: new Date().toISOString(), resumen: resumenDePlaca(r), resultado: r })
}
