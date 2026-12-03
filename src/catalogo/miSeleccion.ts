// Selección PROPIA de fotos para el PDF de cada vendedor (criterio 9): las fotos son del equipo (repertorio compartido en el
// servidor) y nadie las borra para armar su catálogo. Cada teléfono guarda solo qué fotos deja FUERA de su PDF; así las fotos
// nuevas entran por defecto y quitar una de «mi PDF» no cambia nada para los demás.
import { useSyncExternalStore } from 'react'

const CLAVE = 'ap.catalogo.fotosFuera'
type Fuera = Record<string, string[]>
let actual: Fuera = leer()
const oyentes = new Set<() => void>()

function leer(): Fuera {
  try { const v = JSON.parse(localStorage.getItem(CLAVE) ?? '{}'); return v && typeof v === 'object' ? v as Fuera : {} } catch { return {} }
}

/** Alterna si una foto va o no en MI PDF. */
export function alternarEnMiPdf(placa: string, id: string) {
  const l = new Set(actual[placa] ?? [])
  if (l.has(id)) l.delete(id); else l.add(id)
  actual = { ...actual, [placa]: [...l] }
  if (!actual[placa].length) delete actual[placa]
  try { localStorage.setItem(CLAVE, JSON.stringify(actual)) } catch { /* sin espacio: vale para esta sesión */ }
  oyentes.forEach((f) => f())
}

/** Las fotos de un vehículo que van en MI PDF (todas menos las que dejé fuera), en el orden del catálogo. */
export function paraMiPdf<T extends { id: string }>(placa: string, fotos: T[], fuera: Fuera = actual): T[] {
  const f = fuera[placa]
  return f?.length ? fotos.filter((x) => !f.includes(x.id)) : fotos
}

export function useFotosFuera(): Fuera {
  return useSyncExternalStore((f) => { oyentes.add(f); return () => oyentes.delete(f) }, () => actual)
}
