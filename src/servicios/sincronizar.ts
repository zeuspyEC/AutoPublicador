// Puente entre el catálogo y el historial de AutoPublicador (misma placa = mismo vehículo). Las reglas de qué se copia
// están en dominio/sincronia.ts; aquí solo se lee y se escribe donde corresponde.
import type { Unidad } from '../catalogo/inventario'
import { leerUnidadesLocales } from '../catalogo/repositorio'
import { publicacionVigente } from '../dominio/plantillas'
import { SELECCION_VACIA } from '../dominio/retoques'
import { cambiosParaVehiculo, filtrarCambios } from '../dominio/sincronia'
import type { Vehiculo } from '../dominio/tipos'
import { almacen, type Publicacion } from './almacen'
import { normalizarPlaca } from './placa'

/** Unidades del catálogo conocidas en esta página: las de este teléfono al abrirla y luego las que llegan en vivo. */
export const unidadesCatalogo = new Map<string, Unidad>(leerUnidadesLocales().map((u) => [u.placa, u]))

/** Aplica a las publicaciones guardadas con esa placa lo que cambió en la unidad (y rehace su título y descripción). */
export function unidadAlHistorial(u: Unidad, campos: Set<keyof Vehiculo>): boolean {
  if (!campos.size) return false
  const perfil = almacen.perfil(), aj = almacen.ajustes()
  let cambio = false
  const lista = almacen.historial().map((p) => {
    if (normalizarPlaca(p.placa ?? '') !== u.placa) return p
    const c = filtrarCambios(cambiosParaVehiculo(p.vehiculo, p.origenes ?? {}, u), campos)
    if (!c) return p
    cambio = true
    const vehiculo = { ...p.vehiculo, ...c.v }, origenes = { ...p.origenes, ...c.o }
    const textos = perfil ? publicacionVigente({ v: vehiculo, perfil, beneficios: aj.beneficios, ubicacion: aj.ubicacion, respuestas: aj.respuestas }, p.seleccion ?? SELECCION_VACIA) : {}
    return { ...p, vehiculo, origenes, ...textos }
  })
  if (cambio) almacen.reponerHistorial(lista)
  return cambio
}

/** Completa un dato de una publicación guardada (desde los avisos): queda como editado a mano y se rehacen sus textos. */
export function completarPublicacion(id: string, campo: keyof Vehiculo, valor: string): Publicacion | null {
  const perfil = almacen.perfil(), aj = almacen.ajustes()
  let hecha: Publicacion | null = null
  const lista = almacen.historial().map((p) => {
    if (p.id !== id) return p
    const vehiculo = { ...p.vehiculo, [campo]: valor }, origenes = { ...p.origenes, [campo]: 'manual' as const }
    const textos = perfil ? publicacionVigente({ v: vehiculo, perfil, beneficios: aj.beneficios, ubicacion: aj.ubicacion, respuestas: aj.respuestas }, p.seleccion ?? SELECCION_VACIA) : {}
    hecha = { ...p, vehiculo, origenes, ...textos }
    return hecha
  })
  if (hecha) almacen.reponerHistorial(lista)
  return hecha
}

/** Precio más alto con el que esta placa ya se publicó (otra publicación del historial), para detectar una rebaja. */
export function precioPublicado(placa: string, sinId = ''): number {
  return Math.max(0, ...almacen.historial().filter((p) => p.id !== sinId && normalizarPlaca(p.placa ?? '') === placa && p.estado !== 'vendido').map((p) => +p.vehiculo.precio || 0))
}
