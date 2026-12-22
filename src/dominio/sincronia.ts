// Un solo dato para todo el ecosistema: la publicación de AutoPublicador y la unidad del catálogo con la MISMA placa
// comparten precio, precio anterior, kilometraje, color, versión, transmisión, combustible, negociable, puntos a favor y
// las correcciones de la ficha (cilindraje, marca, modelo…). Lo que se edita en uno aparece al instante en el otro.
// Estas funciones solo calculan qué cambia (nada si ya son iguales), así la sincronización nunca entra en un bucle.
import { MAPA_MANUAL, versionDe, type CampoManual, type Unidad } from '../catalogo/inventario'
import type { Origen, Origenes, Vehiculo } from './tipos'

/** Al cambiar el precio: si bajó respecto al precio con el que se empezó a editar (el publicado), ese queda como «antes». 0 = sin precio anterior. */
export function precioAnteriorTras(nuevo: number, base: number, anterior = 0): number {
  if (!(nuevo > 0)) return anterior
  if (base > 0 && nuevo < base) return Math.max(base, anterior)
  return anterior > nuevo ? anterior : 0
}

const DIRECTOS = ['version', 'kilometraje', 'color', 'transmision', 'combustible'] as const
/** Lo escribió o corrigió el vendedor (no viene de una fuente oficial ni de la investigación). */
const delVendedor = (o?: Origen) => o === 'texto' || o === 'manual' || o === 'catalogo' || o === 'auto'
const lineas = (s: string) => s.split('\n').map((l) => l.trim().replace(/^[-•·*]\s*/, '')).filter(Boolean)
/** Motor de la publicación («1.6», «150 cc») a partir del cilindraje escrito en el catálogo («1.6 L», «1600», «150cc»). */
export const motorDeCilindraje = (s: string) => {
  const t = s.trim().replace(',', '.')
  if (/cc$/i.test(t.replace(/[\s.]/g, ''))) return t.replace(/\s*c\.?c\.?$/i, ' cc')
  const n = +t.replace(/\s*(l|lts?|litros?)$/i, '')
  if (n >= 50 && n < 600) return `${n} cc` // una moto: «370» son centímetros cúbicos, no litros
  return n >= 600 ? (Math.round(n / 100) / 10).toFixed(1) : n > 0 ? String(n % 1 ? n : n.toFixed(1)) : t
}
const mismoCilindraje = (a: string, b: string) => motorDeCilindraje(a) === motorDeCilindraje(b)

/** Cambios para la unidad del catálogo a partir de la publicación abierta (null = ya están iguales). */
export function cambiosParaUnidad(u: Unidad, v: Vehiculo, o: Origenes): Partial<Unidad> | null {
  const c: Partial<Unidad> = {}
  if (+v.precio > 0 && +v.precio !== u.precio && delVendedor(o.precio)) c.precio = +v.precio
  const ant = +v.precioAnterior || 0
  if (+v.precio > 0 && o.precioAnterior && ant !== (u.precioAnterior ?? 0)) c.precioAnterior = ant || undefined
  for (const k of DIRECTOS) if (v[k] !== u[k] && (o[k] === 'manual' || (v[k] && delVendedor(o[k])))) c[k] = v[k]
  if (o.negociable === 'manual' && v.negociable !== u.negociable) c.negociable = v.negociable
  if (o.etiquetas === 'manual' && v.etiquetas.join('\n') !== lineas(u.destacados).join('\n')) c.destacados = v.etiquetas.join('\n')
  const manual = { ...u.manual }
  let tocado = false
  for (const [campo, k] of MAPA_MANUAL) {
    if (o[k] !== 'manual') continue
    const valor = String(v[k] ?? '').trim(), ya = manual[campo]?.trim() ?? ''
    const distinto = campo === 'cilindraje' ? (valor ? !ya || !mismoCilindraje(valor, ya) : !!ya) : valor !== ya
    if (distinto) { tocado = true; if (valor) manual[campo] = valor; else delete manual[campo] }
  }
  if (tocado) c.manual = manual
  return Object.keys(c).length ? c : null
}

/**
 * Cambios para la publicación a partir de la unidad del catálogo (null = ya están iguales).
 * soloVacios: al empezar una publicación nueva con esa placa, el catálogo solo completa lo que el texto no trae
 * (y si el texto trae un precio menor, el del catálogo queda como precio anterior).
 */
export function cambiosParaVehiculo(v: Vehiculo, o: Origenes, u: Unidad, soloVacios = false): { v: Partial<Vehiculo>; o: Origenes } | null {
  const nv: Partial<Vehiculo> = {}, no: Origenes = {}
  const poner = <K extends keyof Vehiculo>(k: K, valor: Vehiculo[K]) => { nv[k] = valor; no[k] = 'catalogo' }
  const precioTexto = +v.precio || 0
  if (u.precio > 0 && u.precio !== precioTexto && (!soloVacios || !precioTexto)) poner('precio', String(u.precio))
  const ant = soloVacios && precioTexto && precioTexto < u.precio ? u.precio : u.precioAnterior ?? 0
  if (ant !== (+v.precioAnterior || 0) && !(soloVacios && v.precioAnterior) && o.precioAnterior !== 'manual') poner('precioAnterior', ant ? String(ant) : '')
  for (const k of DIRECTOS) {
    const valor = k === 'version' ? u.version && versionDe(u) : u[k] // la misma que muestra el catálogo
    if (valor && valor !== v[k] && (!soloVacios || !v[k])) poner(k, valor as Vehiculo[typeof k])
  }
  if (!soloVacios && u.negociable !== v.negociable) poner('negociable', u.negociable)
  const destacados = lineas(u.destacados)
  if (destacados.join('\n') !== v.etiquetas.join('\n') && (!soloVacios || !v.etiquetas.length) && (destacados.length || o.etiquetas === 'catalogo')) poner('etiquetas', destacados)
  for (const [campo, k] of MAPA_MANUAL) {
    const m = u.manual?.[campo as CampoManual]?.trim()
    if (!m) continue
    const valor = campo === 'cilindraje' ? motorDeCilindraje(m) : m
    if (String(v[k] ?? '') !== valor && (!soloVacios || !v[k])) poner(k, valor)
  }
  return Object.keys(nv).length ? { v: nv, o: no } : null
}

/** Campos de la publicación afectados por lo que cambió en la unidad (para aplicar solo eso y no pisar lo demás). */
export function camposCambiados(antes: Unidad | undefined, despues: Unidad): Set<keyof Vehiculo> {
  const s = new Set<keyof Vehiculo>()
  const dif = (k: keyof Unidad) => JSON.stringify(antes?.[k] ?? null) !== JSON.stringify(despues[k] ?? null)
  if (dif('precio')) s.add('precio')
  if (dif('precioAnterior')) s.add('precioAnterior')
  for (const k of DIRECTOS) if (dif(k)) s.add(k)
  if (dif('negociable')) s.add('negociable')
  if (dif('destacados')) s.add('etiquetas')
  for (const [campo, k] of MAPA_MANUAL) if ((antes?.manual?.[campo] ?? '') !== (despues.manual?.[campo] ?? '')) s.add(k)
  return s
}

/** Solo los cambios de esos campos. */
export function filtrarCambios(c: { v: Partial<Vehiculo>; o: Origenes } | null, campos: Set<keyof Vehiculo>) {
  if (!c) return null
  const v = Object.fromEntries(Object.entries(c.v).filter(([k]) => campos.has(k as keyof Vehiculo))) as Partial<Vehiculo>
  if (!Object.keys(v).length) return null
  return { v, o: Object.fromEntries(Object.keys(v).map((k) => [k, 'catalogo'])) as Origenes }
}
