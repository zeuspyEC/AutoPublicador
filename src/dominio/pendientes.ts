// Pendientes: qué le falta a cada vehículo (del catálogo o del historial) para estar completo. Un solo cálculo para la
// campana de AutoPublicador y para el catálogo; cada dato se puede completar ahí mismo y se sincroniza con todo.
import { fichaDe, precioDeTexto, seOfrece, type Unidad } from '../catalogo/inventario'
import type { Publicacion } from '../servicios/almacen'
import { normalizarPlaca } from '../servicios/placa'
import { motorDeCilindraje } from './sincronia'
import { vehiculoEsMoto, type Vehiculo } from './tipos'

export type CampoPendiente = 'precio' | 'marca' | 'modelo' | 'anio' | 'cilindraje' | 'kilometraje' | 'transmision' | 'combustible' | 'color' | 'fotos'
export type TipoCampo = 'numero' | 'texto' | 'transmision' | 'combustible' | 'fotos'

export const CAMPOS_PENDIENTE: Record<CampoPendiente, { nombre: string; importante: boolean; tipo: TipoCampo; ayuda?: string }> = {
  precio: { nombre: 'Precio', importante: true, tipo: 'numero', ayuda: 'Ej.: 3990' },
  marca: { nombre: 'Marca', importante: true, tipo: 'texto', ayuda: 'Ej.: Chevrolet' },
  modelo: { nombre: 'Modelo', importante: true, tipo: 'texto', ayuda: 'Ej.: Aveo' },
  anio: { nombre: 'Año', importante: true, tipo: 'numero', ayuda: 'Ej.: 2012' },
  cilindraje: { nombre: 'Cilindraje', importante: true, tipo: 'texto', ayuda: 'Ej.: 1.6 o 150 cc' },
  kilometraje: { nombre: 'Kilometraje', importante: true, tipo: 'numero', ayuda: 'Ej.: 150000' },
  transmision: { nombre: 'Transmisión', importante: false, tipo: 'transmision' },
  combustible: { nombre: 'Combustible', importante: false, tipo: 'combustible' },
  color: { nombre: 'Color', importante: false, tipo: 'texto', ayuda: 'Ej.: Plateado' },
  fotos: { nombre: 'Fotos', importante: false, tipo: 'fotos' },
}
const ORDEN = Object.keys(CAMPOS_PENDIENTE) as CampoPendiente[]

export interface Pendiente {
  clave: string // placa, o el id de la publicación si no tiene placa
  placa: string
  nombre: string
  faltan: CampoPendiente[]
  importantes: number // cuántos de los que faltan son importantes
  publicacion?: string // id de la publicación más reciente con esa placa
  enCatalogo: boolean
}

const ETIQUETA_FICHA: Partial<Record<CampoPendiente, string>> = { marca: 'Marca', modelo: 'Modelo', anio: 'Año', cilindraje: 'Cilindraje', kilometraje: 'Kilometraje', transmision: 'Transmisión', combustible: 'Combustible', color: 'Color' }

function armar(clave: string, placa: string, nombre: string, faltan: CampoPendiente[], publicacion: string | undefined, enCatalogo: boolean): Pendiente | null {
  const f = ORDEN.filter((c) => faltan.includes(c))
  return f.length ? { clave, placa, nombre, faltan: f, importantes: f.filter((c) => CAMPOS_PENDIENTE[c].importante).length, publicacion, enCatalogo } : null
}

/**
 * Vehículos en venta con datos por completar. Si la placa está en el catálogo, manda la unidad (ficha con fuentes
 * oficiales y fotos); las publicaciones sin placa o con placa fuera del catálogo se revisan con sus propios datos.
 * Los reservados y los vendidos no cuentan. Primero los que tienen más datos importantes por completar.
 */
export function pendientes(pubs: Publicacion[], unidades: Unidad[], fotos?: Record<string, number>): Pendiente[] {
  const lista: Pendiente[] = []
  const recientePorPlaca = new Map<string, Publicacion>()
  for (const p of pubs) { const pl = normalizarPlaca(p.placa ?? ''); if (pl && !recientePorPlaca.has(pl)) recientePorPlaca.set(pl, p) }
  const placasCatalogo = new Set<string>()
  for (const u of unidades) {
    placasCatalogo.add(u.placa)
    if (!seOfrece(u)) continue
    const f = fichaDe(u)
    const tiene = new Set(f.datos.map(([k]) => k))
    const faltan = (Object.entries(ETIQUETA_FICHA) as [CampoPendiente, string][]).filter(([c, k]) => !tiene.has(k) && !(f.moto && c === 'transmision')).map(([c]) => c)
    if (!(u.precio > 0)) faltan.push('precio')
    if (fotos && !(fotos[u.placa] > 0)) faltan.push('fotos')
    const p = armar(u.placa, u.placa, [f.marca, f.modelo, f.anio].filter(Boolean).join(' ') || `Placa ${u.placa}`, faltan, recientePorPlaca.get(u.placa)?.id, true)
    if (p) lista.push(p)
  }
  const vistas = new Set<string>()
  for (const p of pubs) {
    const placa = normalizarPlaca(p.placa ?? '')
    if (!seOfrece(p) || (placa && (placasCatalogo.has(placa) || vistas.has(placa)))) continue
    if (placa) vistas.add(placa)
    const v = p.vehiculo
    const faltan: CampoPendiente[] = []
    if (!(+v.precio > 0)) faltan.push('precio')
    if (!v.marca) faltan.push('marca')
    if (!v.modelo) faltan.push('modelo')
    if (!v.anio) faltan.push('anio')
    if (!v.motor) faltan.push('cilindraje')
    if (!v.kilometraje) faltan.push('kilometraje')
    if (!v.transmision && !vehiculoEsMoto(v, placa)) faltan.push('transmision')
    const x = armar(placa || p.id, placa, [v.marca, v.modelo, v.anio].filter(Boolean).join(' ') || (placa ? `Placa ${placa}` : 'Publicación sin nombre'), faltan, p.id, false)
    if (x) lista.push(x)
  }
  return lista.sort((a, b) => b.importantes - a.importantes || b.faltan.length - a.faltan.length)
}

/** Vehículos con algún dato IMPORTANTE por completar (lo que cuenta la campana). */
export const urgentes = (l: Pendiente[]) => l.filter((p) => p.importantes > 0)

/** Valor escrito en el aviso → cambio para la unidad del catálogo (los datos de la ficha van como corrección del vendedor). */
export function completarUnidad(u: Unidad, campo: CampoPendiente, valor: string): Partial<Unidad> | null {
  const t = valor.trim()
  if (!t || campo === 'fotos') return null
  if (campo === 'precio') { const n = precioDeTexto(t); return n > 0 ? { precio: n } : null }
  if (campo === 'kilometraje') { const n = t.replace(/\D/g, ''); return n ? { kilometraje: n } : null }
  if (campo === 'marca' || campo === 'modelo' || campo === 'anio' || campo === 'cilindraje') {
    const v = campo === 'anio' ? t.replace(/\D/g, '').slice(0, 4) : t
    return v ? { manual: { ...u.manual, [campo]: v } } : null
  }
  return { [campo]: t }
}

/** Valor escrito en el aviso → campo y valor de la publicación de AutoPublicador. */
export function completarVehiculo(campo: CampoPendiente, valor: string): [keyof Vehiculo, string] | null {
  const t = valor.trim()
  if (!t || campo === 'fotos') return null
  if (campo === 'precio') { const n = precioDeTexto(t); return n > 0 ? ['precio', String(Math.round(n))] : null }
  if (campo === 'kilometraje' || campo === 'anio') { const n = t.replace(/\D/g, '').slice(0, campo === 'anio' ? 4 : 9); return n ? [campo, n] : null }
  if (campo === 'cilindraje') return ['motor', motorDeCilindraje(t)]
  return [campo, t]
}

/** «cilindraje y kilometraje», «precio, año y cilindraje». */
export function listaCampos(c: CampoPendiente[]): string {
  const n = c.map((x) => CAMPOS_PENDIENTE[x].nombre.toLowerCase())
  return n.length > 1 ? `${n.slice(0, -1).join(', ')} y ${n.at(-1)}` : n[0] ?? ''
}
