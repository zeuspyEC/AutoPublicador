// Identidad del negocio en los PDF: nombre, logo y contacto. El teléfono y el sector salen del perfil y los ajustes
// guardados en ESTE teléfono (nunca se escriben en el código): cada vendedor exporta con sus propios datos.
import { almacen, guardarJson, leerJson } from '../servicios/almacen'
import { normalizarTelefono, telefonoValido } from '../dominio/telefono'
import logo from './marca/logo.png'

export const LOGO = logo
export const NEGOCIO_PREDETERMINADO = 'Tu Primer Carro'
const CLAVE = 'ap.catalogo.marca'

export interface Contacto {
  negocio: string
  telefono: string // «098 765 4321» (para leer), vacío si no hay
  whatsapp: string // https://wa.me/593…, vacío si no hay
  ubicacion: string // solo el sector («El Inca»): la dirección exacta se da por WhatsApp al agendar la visita
  horario: string
}

/** «0987654321» → «098 765 4321». */
export const telefonoLegible = (t: string) => {
  const d = normalizarTelefono(t)
  return /^09\d{8}$/.test(d) ? `${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}` : t.trim()
}

export function contacto(): Contacto {
  const perfil = almacen.perfil()
  const ajustes = almacen.ajustes()
  let negocio = NEGOCIO_PREDETERMINADO
  negocio = leerJson<{ negocio?: string }>(CLAVE, {}).negocio || negocio
  const t = perfil?.telefono ?? ''
  return {
    negocio,
    telefono: t ? telefonoLegible(t) : '',
    ubicacion: ajustes.ubicacion,
    whatsapp: telefonoValido(t) ? `https://wa.me/593${normalizarTelefono(t).slice(1)}` : '',
    horario: perfil?.horario ?? '',
  }
}

/** Guarda el teléfono en el perfil del vendedor (el mismo de AutoPublicador) sin tocar lo demás. */
export function guardarTelefono(t: string) {
  const p = almacen.perfil()
  almacen.guardarPerfil({ nombre: p?.nombre ?? '', estiloTelefono: p?.estiloTelefono ?? 'guiones', horario: p?.horario ?? '', telefono: t })
}

/** La ubicación es la misma de AutoPublicador (Ajustes): se cambia en los dos lados a la vez. */
export function guardarUbicacion(ubicacion: string) {
  if (ubicacion) almacen.guardarAjustes({ ...almacen.ajustes(), ubicacion })
}

/** ¿Escribieron la dirección exacta (calles, «Av.», numeración) en vez del sector? Así el cliente iría directo al patio
 * sin escribirle al vendedor, y él no sabría que la venta vino por su catálogo. */
export function pareceDireccion(t: string): boolean {
  return /\b(av|avda|avenida|calle|pasaje|psje|intersecci[oó]n|esquina)\b\.?|\s(y|e)\s+\S|\b[nseo]?\d+[a-z]?\s*-\s*\d+|#\s*\d/i.test(t)
}

/** Enlace de WhatsApp al vendedor con un mensaje ya escrito (qué vehículo y que viene del catálogo). */
export function whatsappCon(c: Pick<Contacto, 'whatsapp'>, mensaje?: string): string | undefined {
  if (!c.whatsapp) return undefined
  return mensaje ? `${c.whatsapp}?text=${encodeURIComponent(mensaje)}` : c.whatsapp
}

export function guardarNegocio(negocio: string) {
  guardarJson(CLAVE, { negocio })
}
