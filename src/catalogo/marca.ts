// Identidad del negocio en los PDF: nombre, logo y contacto. El teléfono y el sector salen del perfil y los ajustes
// guardados en ESTE teléfono (nunca se escriben en el código): cada vendedor exporta con sus propios datos.
import { useEffect } from 'react'
import { almacen, guardarJson, leerJson } from '../servicios/almacen'
import { normalizarTelefono, telefonoValido } from '../dominio/telefono'
import { configServidor, identidadGuardada, pedirJson } from '../servicios/servidorPropio'
import type { Ajustes, Perfil } from '../dominio/tipos'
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

// ── Datos del negocio en el servidor (v0.46, pedido de Órbita autorizado por el dueño el 2026-12-21) ── Los mismos con que
// se dibujan las fotos con precio y el PDF (contacto() y el nombre del perfil): Órbita los lee de /catalogo «negocio» en vez
// de tenerlos escritos a mano. Solo los sube el administrador; un dato que falta va como null y nunca se inventa.
export interface DatosNegocio { nombre: string | null; asesor: string | null; telefono: string | null; ubicacion: string | null }

const dato = (s?: string) => { const t = (s ?? '').replace(/\s+/g, ' ').trim(); return t.length >= 2 && t.length <= 80 ? t : null }

export function datosNegocio(): DatosNegocio {
  const c = contacto(), p = almacen.perfil()
  return { nombre: dato(c.negocio), asesor: dato(p?.nombre), telefono: telefonoValido(p?.telefono ?? '') ? c.telefono : null, ubicacion: dato(c.ubicacion) }
}

/** Las ventajas que van en la portada y en cada ficha («Garantía incluida»…): las activas de Ajustes. */
export const ventajasActivas = () => almacen.ajustes().beneficios.filter((b) => b.activo).map((b) => b.texto)

// Desde la v0.53 van también el horario y las ventajas, lo demás que lleva el PDF: con ellos el servidor lo rehace solo, igual
// que este teléfono (servidor-local/dibujante.py). Órbita no los recibe.
interface DatosPdf extends DatosNegocio { horario: string; ventajas: string[] }

/** Al revés: la página que abre el servidor para dibujar guarda los datos que él tiene donde la app los lee siempre. */
export function usarDatosPdf(n: Partial<DatosPdf>) {
  almacen.guardarPerfil({ nombre: n.asesor ?? '', telefono: n.telefono ?? '', estiloTelefono: 'puntos', horario: n.horario ?? '' })
  almacen.guardarAjustes({ ...almacen.ajustes(), ubicacion: n.ubicacion ?? '', beneficios: (n.ventajas ?? []).map((texto, i) => ({ id: `v${i}`, texto, activo: true })) })
  guardarNegocio(n.nombre ?? '')
}

// Espera tras el último cambio: en Ajustes el perfil se guarda mientras se escribe; sin ella cada letra sería un cambio a medias
const REVISION_NEGOCIO_MS = 10 * 60000, REINTENTO_NEGOCIO_MS = 60000, CALMA_NEGOCIO_MS = 3000

/** Sube los datos del negocio al servidor al abrir la app, unos segundos después de cambiar el perfil o los ajustes y cada 10 minutos
 *  (por si el servidor los perdió: si no cambiaron, el servidor no anota nada). Sin señal, reintenta cada minuto. Con la
 *  clave de un vendedor no sube nada (el servidor tampoco lo dejaría). */
export function useNegocioEnServidor(perfil: Perfil | null, ajustes: Ajustes, activo: boolean) {
  useEffect(() => {
    if (!activo) return
    let vivo = true, reloj = 0
    const enviar = async () => {
      const c = configServidor()
      if (!c?.clave || identidadGuardada(c)?.rol === 'vendedor') return
      const publicos = datosNegocio()
      const n: DatosPdf = { ...publicos, horario: almacen.perfil()?.horario ?? '', ventajas: ventajasActivas() }
      let espera = REVISION_NEGOCIO_MS
      if (Object.values(publicos).some(Boolean)) {
        try {
          await pedirJson(c, '/catalogo/negocio', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(n) }, 20000)
        } catch (e) {
          const datos = (e as { datos?: { soloAdministrador?: boolean } }).datos
          if (datos?.soloAdministrador) return // es un vendedor
          if (!datos) espera = REINTENTO_NEGOCIO_MS // sin respuesta: se reintenta pronto
        }
      }
      if (vivo) reloj = window.setTimeout(enviar, espera)
    }
    reloj = window.setTimeout(enviar, CALMA_NEGOCIO_MS)
    return () => { vivo = false; clearTimeout(reloj) }
  }, [perfil, ajustes, activo])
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
