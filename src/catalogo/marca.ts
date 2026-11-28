// Identidad del negocio en los PDF: nombre, logo y contacto. El teléfono y la ubicación salen del perfil y los ajustes
// guardados en ESTE teléfono (nunca se escriben en el código): cada vendedor exporta con sus propios datos.
import { almacen } from '../servicios/almacen'
import { normalizarTelefono, telefonoValido } from '../dominio/telefono'
import logo from './marca/logo.png'

export const LOGO = logo
export const NEGOCIO_PREDETERMINADO = 'Tu Primer Carro'
const CLAVE = 'ap.catalogo.marca'

export interface Contacto {
  negocio: string
  telefono: string // «098 765 4321» (para leer), vacío si no hay
  whatsapp: string // https://wa.me/593…, vacío si no hay
  ubicacion: string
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
  try { negocio = (JSON.parse(localStorage.getItem(CLAVE) ?? '{}') as { negocio?: string }).negocio || negocio } catch { /* predeterminado */ }
  const t = perfil?.telefono ?? ''
  return {
    negocio,
    telefono: t ? telefonoLegible(t) : '',
    whatsapp: telefonoValido(t) ? `https://wa.me/593${normalizarTelefono(t).slice(1)}` : '',
    ubicacion: ajustes.ubicacion,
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

export function guardarNegocio(negocio: string) {
  try { localStorage.setItem(CLAVE, JSON.stringify({ negocio })) } catch { /* sin almacenamiento */ }
}
