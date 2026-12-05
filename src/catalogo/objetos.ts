// Direcciones temporales (blob:) de las fotos guardadas en el teléfono. Cambian cada vez que se abre la app, así que la
// huella de una hoja del PDF usa el id de la foto en vez de la dirección: la hoja ya dibujada sirve también mañana.
const idPorUrl = new Map<string, string>()
const urlPorId = new Map<string, string>()

/** Una sola dirección por foto (se reutiliza) y se recuerda de qué foto es. */
export function urlDeFoto(id: string, blob: Blob): string {
  let u = urlPorId.get(id)
  if (!u) { u = URL.createObjectURL(blob); urlPorId.set(id, u); idPorUrl.set(u, id) }
  return u
}

/** Cambia cada dirección blob: del texto por el id de su foto (las que no son de una foto quedan igual). */
export const sinDireccionesTemporales = (t: string) => t.replace(/blob:[^"')\s]+/g, (u) => (idPorUrl.has(u) ? `foto:${idPorUrl.get(u)}` : u))

/** La foto se borró o ya se subió: se suelta su dirección temporal. */
export function soltarFoto(id: string) {
  const u = urlPorId.get(id)
  if (!u) return
  URL.revokeObjectURL(u); urlPorId.delete(id); idPorUrl.delete(u)
}
