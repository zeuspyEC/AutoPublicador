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

/**
 * Pide al servidor la foto con el lado corto en `lado` px (múltiplos de 120, como los guarda el servidor). Solo para fotos
 * del servidor del negocio («…/fotos/PLACA/id.jpg» y la mejorada, «…/id/marketplace.jpg?v=…»); las del teléfono (blob:) y las demás van igual. Un servidor que aún no
 * conoce «?lado» entrega la original: nada se rompe.
 */
export function fotoAlTamano(url: string, lado: number): string {
  if (!(lado > 0) || !/^https?:\/\/[^?#]+\/fotos\/[A-Z0-9]{4,10}\/[0-9a-f]{32}(\.jpg|\/marketplace\.jpg\?v=[\w:.-]*)$/i.test(url)) return url
  return `${url}${url.includes('?') ? '&' : '?'}lado=${Math.ceil(lado / 120) * 120}`
}

/** Dónde está el vehículo de la foto (fracciones de la foto). Lo calcula SOLO el servidor (servidor-local/encuadre.py) al
 * subirse la foto, sin que nadie haga nada. `ninguno`: no hay un vehículo claro (interior, motor…): foto completa y centrada. */
export interface Encuadre { x?: number; y?: number; w?: number; h?: number; ninguno?: boolean }
/** Parte de la foto que se muestra en un recuadro (fracciones de la foto). */
export interface Recorte { x: number; y: number; w: number; h: number }

/**
 * Recorte de la foto para un recuadro de proporción `aspecto` (ancho/alto) que muestra ENTERO el vehículo y lo centra:
 * el más pequeño de esa proporción que contiene el encuadre, centrado en él y sin salirse de la foto. Límites: no acerca
 * más de `zoomMax` veces (se vería pixelado y sin contexto) ni deja el recorte con menos de `pxMinimos` píxeles de ancho
 * de la foto original (para no ampliar de más). Sin encuadre (o «ninguno»): null = la foto centrada de siempre.
 */
export function recorteFoto(e: Encuadre | null | undefined, ancho: number | undefined, alto: number | undefined, aspecto: number,
  opciones: { zoomMax?: number; pxMinimos?: number } = {}): Recorte | null {
  if (!e || e.ninguno || !(ancho! > 0) || !(alto! > 0) || !(aspecto > 0)) return null
  const W = ancho!, H = alto!
  if (![e.x, e.y, e.w, e.h].every((v) => typeof v === 'number' && Number.isFinite(v)) || !(e.w! > 0) || !(e.h! > 0)) return null
  const fx = e.x! * W, fy = e.y! * H, fw = e.w! * W, fh = e.h! * H
  // El recorte más grande de esa proporción que cabe en la foto («cover» de siempre)
  const anchoMax = W / H > aspecto ? H * aspecto : W
  let cw = Math.max(fw, fh * aspecto, anchoMax / (opciones.zoomMax ?? 2.5), opciones.pxMinimos ?? 0)
  cw = Math.min(cw, anchoMax)
  const ch = cw / aspecto
  const x = Math.min(Math.max(fx + fw / 2 - cw / 2, 0), W - cw)
  const y = Math.min(Math.max(fy + fh / 2 - ch / 2, 0), H - ch)
  return { x: x / W, y: y / H, w: cw / W, h: ch / H }
}

/** Estilo de la <img> para mostrar ese recorte llenando su recuadro (el recuadro: position relative y overflow hidden). */
export const estiloRecorte = (r: Recorte) => ({
  position: 'absolute' as const, maxWidth: 'none', maxHeight: 'none', objectFit: 'fill' as const,
  width: `${100 / r.w}%`, height: `${100 / r.h}%`, left: `${(-r.x / r.w) * 100}%`, top: `${(-r.y / r.h) * 100}%`,
})
