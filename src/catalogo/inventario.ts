// Catálogo para clientes: los vehículos en venta (placa + precio), sus datos oficiales (SRI + ATM) y lo que el vendedor
// completa. De aquí salen la ficha técnica, el resumen del precio con las deudas y el texto para WhatsApp.
// Solo datos del VEHÍCULO: el servidor ya quita cualquier dato del propietario.
import { ALIAS_MARCA } from '../dominio/catalogo'
import type { Publicacion } from '../servicios/almacen'
import { normalizarPlaca, placaValida } from '../servicios/placa'
import { titulo } from '../placas/consulta'
import { dinero, interpretacion, nivelDeVerificacion, valoresPendientes, type RespuestaConsulta } from '../placas/informe'

/** Los valores pendientes del SRI: los paga el comprador aparte, o el precio ya los incluye. */
export type Deudas = 'aparte' | 'incluidas'
export type EstadoUnidad = 'disponible' | 'reservado' | 'vendido'

export interface Unidad {
  placa: string
  precio: number
  agregado: string
  consulta?: RespuestaConsulta
  error?: string // la consulta falló: se puede reintentar
  // Lo que completa el vendedor (o llega del historial de AutoPublicador)
  version: string
  kilometraje: string
  color: string
  transmision: string
  combustible: string
  destacados: string // una línea por cada punto a favor: «Llantas nuevas», «Recién afinado»
  deudas: Deudas
  negociable: boolean
  estado: EstadoUnidad
  foto?: boolean // tiene foto guardada en este teléfono (IndexedDB)
}

export const UNIDAD_VACIA: Omit<Unidad, 'placa' | 'precio' | 'agregado'> = {
  version: '', kilometraje: '', color: '', transmision: '', combustible: '', destacados: '', deudas: 'aparte', negociable: true, estado: 'disponible',
}

/**
 * «MCW0516 -> 3.990», «PXT-716: $3,750», «TST411 3200»: placa y precio por línea. En Ecuador el punto separa miles
 * («3.990» = 3990); si tras el separador hay 1 o 2 cifras son centavos.
 */
export function leerLista(texto: string): { filas: { placa: string; precio: number }[]; malas: string[] } {
  const filas: { placa: string; precio: number }[] = []
  const malas: string[] = []
  for (const linea of texto.split(/\n|;/).map((l) => l.trim()).filter(Boolean)) {
    const m = linea.match(/^([A-Za-z]{2,3}[\s-]?\d{3,4}[A-Za-z]?)\s*(?:[-=]+>|→|:|=|,|\s)\s*\$?\s*([\d.,\s]+)$/)
    const placa = m ? normalizarPlaca(m[1]) : ''
    const precio = m ? precioDeTexto(m[2]) : 0
    if (!m || !placaValida(placa) || !(precio > 0)) { malas.push(linea); continue }
    const i = filas.findIndex((f) => f.placa === placa)
    if (i >= 0) filas[i] = { placa, precio }; else filas.push({ placa, precio })
  }
  return { filas, malas }
}

export function precioDeTexto(s: string): number {
  const t = s.replace(/\s/g, '')
  if (!t) return 0
  const m = t.match(/^(.*?)[.,](\d{1,2})$/) // centavos: «3990,50»
  const entero = (m ? m[1] : t).replace(/[.,]/g, '')
  return +(m ? `${entero}.${m[2]}` : entero) || 0
}

/** Recorta la consulta a lo que usa el catálogo (los pagos y detalles ocupan mucho y no se muestran). */
export function recortar(r: RespuestaConsulta): RespuestaConsulta {
  const { pagos: _p, detallesPago: _d, planExcepcional: _e, ...sri } = r.sri
  return { placa: r.placa, consultado: r.consultado, sri, atm: { ...r.atm, revisiones: (r.atm.revisiones ?? []).slice(0, 3) } }
}

const sinTildes = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

export interface Ficha {
  marca: string
  modelo: string
  anio: string
  datos: [string, string][] // ficha técnica en orden, solo lo que hay
}

/** Ficha técnica: SRI primero (más completo), ATM como respaldo; lo del vendedor completa lo que no tiene ninguna fuente. */
export function fichaDe(u: Unidad): Ficha {
  const r = u.consulta
  const b = r?.sri.encontrada ? r.sri.base ?? {} : {}
  const t = r?.atm.encontrada ? r.atm : undefined
  const marcaCruda = String(b.descripcionMarca ?? t?.marca ?? '').trim()
  const marca = ALIAS_MARCA[marcaCruda.toLowerCase()] ?? titulo(marcaCruda)
  const modelo = titulo(b.descripcionModelo ?? t?.modelo ?? '')
  const anio = String(b.anioAuto ?? t?.anio ?? '').match(/\d{4}/)?.[0] ?? ''
  const h = r ? interpretacion(r)?.hallazgos ?? [] : []
  const de = (campo: string) => { const x = h.find((y) => y.campo === campo); return x ? x.opciones?.[0] ?? x.valor : '' }
  const motor = de('motor')
  const cilindraje = !motor ? '' : /cc/i.test(motor) ? motor : `${motor} L`
  const km = u.kilometraje.replace(/\D/g, '')
  const pagado = String(b.ultimoAnioPagado ?? '').match(/\d{4}/)?.[0] ?? ''
  const datos: [string, string][] = [
    ['Marca', marca], ['Modelo', modelo], ['Versión', u.version], ['Año', anio], ['Cilindraje', cilindraje],
    ['Kilometraje', km ? `${(+km).toLocaleString('es-EC')} km` : ''], ['Transmisión', u.transmision || de('transmision')],
    ['Combustible', u.combustible], ['Color', u.color || de('color')], ['Carrocería', de('carroceria')], ['Puertas', de('puertas')],
    ['País de origen', titulo(b.descripcionPais)], ['Matrícula pagada hasta', pagado], ['Placa', u.placa],
  ]
  return { marca, modelo, anio, datos: datos.filter(([, v]) => v) }
}

export interface Cuentas {
  precio: number
  pendientes: number
  rubros: { nombre: string; valor: number }[]
  totalAlDia: number // lo que paga el comprador para tenerlo al día
  consultado: boolean // hay datos del SRI
}

export function cuentasDe(u: Unidad): Cuentas {
  const sri = u.consulta?.sri
  if (!sri?.encontrada) return { precio: u.precio, pendientes: 0, rubros: [], totalAlDia: u.precio, consultado: false }
  const v = valoresPendientes(sri)
  const rubros = v.rubros.map((x) => {
    const anios = x.anioDesdePago && x.anioHastaPago && x.anioDesdePago !== x.anioHastaPago ? ` ${x.anioDesdePago}–${x.anioHastaPago}` : x.anioHastaPago ? ` ${x.anioHastaPago}` : ''
    return { nombre: `${titulo(x.descripcionRubro)}${anios}`, valor: +(x.valorRubro ?? 0) || 0 }
  })
  const pendientes = Math.round(v.total * 100) / 100
  return { precio: u.precio, pendientes, rubros, totalAlDia: u.deudas === 'incluidas' ? u.precio : Math.round((u.precio + pendientes) * 100) / 100, consultado: true }
}

/** Razones del precio: solo hechos (datos oficiales y lo que escribió el vendedor), nada inventado. */
export function razonesDe(u: Unidad, c = cuentasDe(u)): string[] {
  const r = u.destacados.split('\n').map((l) => l.trim().replace(/^[-•·*]\s*/, '')).filter(Boolean)
  if (c.consultado) {
    if (c.pendientes <= 0) r.push('Sin valores pendientes en el SRI.')
    else if (u.deudas === 'incluidas') r.push(`El precio ya incluye los valores pendientes en el SRI (${dinero(c.pendientes)}).`)
  }
  const con = u.consulta
  if (con && nivelDeVerificacion(con) === 'verificada') r.push('Marca, modelo y año verificados en dos fuentes oficiales: SRI y ATM.')
  const pagado = String(con?.sri.base?.ultimoAnioPagado ?? '').match(/\d{4}/)?.[0]
  if (pagado) r.push(`Matrícula pagada hasta ${pagado}.`)
  const desde = con?.sri.resumenPagos?.primerPago?.slice(0, 4)
  if (desde) r.push(`Historial de pagos en el SRI desde ${desde}.`)
  return r
}

export interface Filtro { texto: string; desde: string; hasta: string; anioDesde: string; sinDeudas: boolean; verVendidos: boolean }
export const FILTRO_VACIO: Filtro = { texto: '', desde: '', hasta: '', anioDesde: '', sinDeudas: false, verVendidos: false }

export function filtrar(lista: Unidad[], f: Filtro): Unidad[] {
  const palabras = sinTildes(f.texto).split(/\s+/).filter(Boolean)
  return lista.filter((u) => {
    if (!f.verVendidos && u.estado === 'vendido') return false
    if (f.desde && u.precio < precioDeTexto(f.desde)) return false
    if (f.hasta && u.precio > precioDeTexto(f.hasta)) return false
    const ficha = fichaDe(u)
    if (f.anioDesde && +(ficha.anio || 0) < +f.anioDesde) return false
    if (f.sinDeudas && cuentasDe(u).pendientes > 0) return false
    const texto = sinTildes(`${u.placa} ${ficha.marca} ${ficha.modelo} ${ficha.anio} ${u.version} ${u.color}`)
    return palabras.every((p) => texto.includes(p))
  })
}

export type Orden = 'precio' | 'precio-desc' | 'anio' | 'marca'
export const ordenar = (lista: Unidad[], por: Orden) => [...lista].sort((a, b) => {
  if (por === 'precio') return a.precio - b.precio
  if (por === 'precio-desc') return b.precio - a.precio
  const fa = fichaDe(a), fb = fichaDe(b)
  return por === 'anio' ? +(fb.anio || 0) - +(fa.anio || 0) : `${fa.marca} ${fa.modelo}`.localeCompare(`${fb.marca} ${fb.modelo}`)
})

/** «$3.990» (sin centavos si es redondo). */
export const precio = (n: number) => `$${n.toLocaleString('es-EC', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`

export const nombreCorto = (u: Unidad) => { const f = fichaDe(u); return [f.marca, f.modelo, f.anio].filter(Boolean).join(' ') || u.placa }

/** Texto del catálogo para WhatsApp: una línea por vehículo, en el orden elegido. */
export function textoWhatsApp(lista: Unidad[], contacto: { telefono: string; ubicacion: string }, negocio: string): string {
  const l = [`*${negocio.toUpperCase()}* · Vehículos disponibles`, '']
  lista.forEach((u, i) => {
    const c = cuentasDe(u)
    const extra = !c.consultado ? '' : c.pendientes <= 0 ? ' · sin valores pendientes'
      : u.deudas === 'incluidas' ? ' (incluye los valores pendientes)' : ` + ${dinero(c.pendientes)} de valores pendientes en el SRI`
    l.push(`${i + 1}. ${nombreCorto(u)} — *${precio(u.precio)}*${extra}`)
  })
  l.push('', 'Datos verificados en el SRI y la ATM.')
  if (contacto.ubicacion) l.push(`📍 ${contacto.ubicacion}`)
  if (contacto.telefono) l.push(`📞 ${contacto.telefono}`)
  return l.join('\n')
}

/** Publicaciones del historial con placa y precio → unidades del catálogo (se conservan los datos del vendedor). */
export function desdeHistorial(pubs: Publicacion[], ya: Unidad[]): Unidad[] {
  const hay = new Set(ya.map((u) => u.placa))
  const nuevas: Unidad[] = []
  for (const p of pubs) {
    const placa = normalizarPlaca(p.placa ?? '')
    const precio = +(p.vehiculo.precio || 0)
    if (!placaValida(placa) || !(precio > 0) || hay.has(placa) || p.estado === 'vendido') continue
    hay.add(placa)
    const v = p.vehiculo
    nuevas.push({
      ...UNIDAD_VACIA, placa, precio, agregado: new Date().toISOString(), estado: p.estado ?? 'disponible', negociable: v.negociable,
      version: v.version, kilometraje: v.kilometraje, color: v.color, transmision: v.transmision, combustible: v.combustible,
    })
  }
  return nuevas
}

export const FILAS_PORTADA = 10
const FILAS_INDICE = 22

/** Reparte el índice: hasta 10 vehículos en la portada y 22 por cada hoja más. */
export function paginasIndice(n: number): number[][] {
  const idx = Array.from({ length: n }, (_, i) => i)
  const pags = [idx.slice(0, FILAS_PORTADA)]
  for (let i = FILAS_PORTADA; i < n; i += FILAS_INDICE) pags.push(idx.slice(i, i + FILAS_INDICE))
  return pags
}

export const fechaLarga = (d = new Date()) => d.toLocaleDateString('es-EC', { day: 'numeric', month: 'long', year: 'numeric' })

// ── Guardado en este navegador ──
const CLAVE = 'ap.catalogo'
export const almacenCatalogo = {
  leer: (): Unidad[] => { try { return (JSON.parse(localStorage.getItem(CLAVE) ?? '[]') as Unidad[]).map((u) => ({ ...UNIDAD_VACIA, ...u })) } catch { return [] } },
  guardar: (l: Unidad[]) => { try { localStorage.setItem(CLAVE, JSON.stringify(l)) } catch { /* sin espacio: se sigue sin guardar */ } },
}
