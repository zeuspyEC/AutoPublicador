// Íconos de la interfaz: UN solo juego de línea (lucide), mismo tamaño y trazo en todas partes y del color del texto que
// acompañan (pase de íconos de unslop: nada de emoji como ícono o adorno en la interfaz). Los emoji de los TEXTOS de las
// publicaciones (títulos y descripciones para Facebook) son contenido y no se tocan.
import type { LucideIcon } from 'lucide-react'

export function Ico({ i: Icono, titulo }: { i: LucideIcon; titulo?: string }) {
  return <Icono className="ico" size={16} strokeWidth={1.5} aria-hidden={titulo ? undefined : true} aria-label={titulo} role={titulo ? 'img' : undefined} />
}

/** Punto de estado (p. ej., la conexión): el color dice el estado y el texto de al lado lo explica. */
export function Punto({ estado }: { estado: 'ok' | 'espera' | 'mal' | 'neutro' }) {
  return <span className={`punto ${estado}`} aria-hidden="true" />
}
