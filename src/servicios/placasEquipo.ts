// Placas que consultó TODO el equipo (historial acumulado del servidor, criterio 17): cada consulta de cualquier teléfono
// se anota en el servidor (una fila por placa, sin duplicados) y la lista vuelve a cada teléfono para autocompletar la
// placa en las tres apps. Sin servidor configurado no hace nada (queda el historial propio del teléfono).
import { useEffect, useState } from 'react'
import { configServidor, idDispositivo } from './servidorPropio'

export interface PlacaEquipo { placa: string; vehiculo: string; primera: string; ultima: string; veces: number }
const CLAVE = 'ap.placas.equipo'
export const PLACA_CONSULTADA = 'ap-placa-consultada' // lo dispara almacen.guardarPlaca
const CAMBIO = 'ap-placas-equipo'

export function placasEquipoGuardadas(): PlacaEquipo[] {
  try { const v = JSON.parse(localStorage.getItem(CLAVE) ?? '[]'); return Array.isArray(v) ? v as PlacaEquipo[] : [] } catch { return [] }
}

function conexion() {
  const c = configServidor()
  return c ? { base: c.url, cab: { 'X-Clave': c.clave, 'X-Dispositivo': idDispositivo() } } : null
}

/** Trae la lista del equipo (y la deja guardada para usarla sin señal). */
export async function actualizarPlacasEquipo(): Promise<PlacaEquipo[]> {
  const s = conexion()
  if (!s) return placasEquipoGuardadas()
  try {
    const r = await fetch(`${s.base}/catalogo/placas`, { headers: s.cab, signal: AbortSignal.timeout(10000) })
    if (!r.ok) return placasEquipoGuardadas()
    const lista = (await r.json()) as PlacaEquipo[]
    if (!Array.isArray(lista)) return placasEquipoGuardadas()
    try { localStorage.setItem(CLAVE, JSON.stringify(lista)) } catch { /* sin espacio: queda en memoria */ }
    window.dispatchEvent(new Event(CAMBIO))
    return lista
  } catch { return placasEquipoGuardadas() }
}

/** Anota en el servidor que se consultó la placa (sin esperar: si no hay señal, queda en el historial del teléfono). */
export function anotarPlacaEquipo(placa: string, vehiculo: string) {
  const s = conexion()
  if (!s) return
  void fetch(`${s.base}/catalogo/placas/${encodeURIComponent(placa)}`, {
    method: 'PUT', headers: { ...s.cab, 'Content-Type': 'application/json' }, body: JSON.stringify({ vehiculo }), signal: AbortSignal.timeout(10000),
  }).then(() => actualizarPlacasEquipo(), () => undefined)
}

// Cada placa guardada en el historial del teléfono se anota también en el del equipo
if (typeof window !== 'undefined') {
  window.addEventListener(PLACA_CONSULTADA, (e) => {
    const d = (e as CustomEvent<{ placa: string; vehiculo: string }>).detail
    if (d?.placa) anotarPlacaEquipo(d.placa, d.vehiculo)
  })
}

/** Lista del equipo para usar en pantalla: la guardada al instante y la del servidor al llegar. */
export function usePlacasEquipo(): PlacaEquipo[] {
  const [lista, setLista] = useState(placasEquipoGuardadas)
  useEffect(() => {
    const f = () => setLista(placasEquipoGuardadas())
    window.addEventListener(CAMBIO, f)
    void actualizarPlacasEquipo()
    return () => window.removeEventListener(CAMBIO, f)
  }, [])
  return lista
}
