// Selección PROPIA de fotos para el PDF de cada vendedor (criterio 9): las fotos son del equipo (repertorio compartido en el
// servidor) y nadie las borra para armar su catálogo. Cada teléfono guarda solo qué fotos deja FUERA de su PDF; así las fotos
// nuevas entran por defecto y quitar una de «mi PDF» no cambia nada para los demás.
import { useSyncExternalStore } from 'react'
import { guardarJson, leerJson } from '../servicios/almacen'

const CLAVE = 'ap.catalogo.fotosFuera'
export type Fuera = Record<string, string[]>
let actual: Fuera = leer()
const oyentes = new Set<() => void>()

function leer(): Fuera {
  return Object.fromEntries(Object.entries(leerJson<Fuera>(CLAVE, {})).filter(([, l]) => Array.isArray(l)))
}

/** Alterna si una foto va o no en MI PDF. */
export function alternarEnMiPdf(placa: string, id: string) {
  const l = new Set(actual[placa] ?? [])
  if (l.has(id)) l.delete(id); else l.add(id)
  actual = { ...actual, [placa]: [...l] }
  if (!actual[placa].length) delete actual[placa]
  guardarJson(CLAVE, actual) // si no cabe, vale para esta sesión y la página avisa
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
