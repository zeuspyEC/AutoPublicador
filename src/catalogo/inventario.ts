// Catálogo para clientes: los vehículos en venta (placa + precio), sus datos oficiales (SRI, ATM y, con el servidor propio,
// la AMT de Quito) y lo que el vendedor completa. De aquí salen la ficha técnica, el resumen del precio con las deudas y el texto para WhatsApp.
// Solo datos del VEHÍCULO: el servidor ya quita cualquier dato del propietario.
import { ALIAS_MARCA } from '../dominio/catalogo'
import { COMBUSTIBLE_MOTO, PLACA_MOTO, TIPO_MOTO } from '../dominio/tipos'
import type { Publicacion } from '../servicios/almacen'
import { normalizarPlaca, placaValida, versionSinRepetir } from '../servicios/placa'
import { titulo } from '../placas/consulta'
import { estadoRtv, fecha, fuentesConDatos, interpretacion, kilometraje, resumenRtv, tipoAmt, NOMBRE_FUENTE, nivelDeVerificacion, valoresPendientes, deudasSinConfirmar, type AmtConsulta, type Fuente, type RespuestaConsulta } from '../placas/informe'
import { dinero, km as kmTexto, plano, precio } from '../dominio/formato' // km: aquí «km» es una variable local
import contrato from '../contrato.json'
import type { ItemFeria } from '../dominio/plantillas'

/** Lo que el servidor acepta en cada dato (src/contrato.json): los campos de la ficha no dejan escribir más. */
export const LIMITES = contrato.limites

/** Los valores pendientes del SRI: los paga el comprador aparte, o el precio ya los incluye. */
export type Deudas = 'aparte' | 'incluidas'
export type EstadoUnidad = 'disponible' | 'reservado' | 'vendido'

/** Un detalle de su estado que conviene decirle al cliente antes de que venga («Rayón en la puerta»). */
export type TipoDetalle = 'pintura' | 'golpe' | 'llantas' | 'motor' | 'mantenimiento' | 'interior' | 'otro'
export interface Detalle { tipo: TipoDetalle; texto: string }
export const NOMBRE_DETALLE: Record<TipoDetalle, string> = {
  pintura: 'Pintura', golpe: 'Golpe', llantas: 'Llantas', motor: 'Motor', mantenimiento: 'Mantenimiento', interior: 'Interior', otro: 'Otro',
}
/** Lo que un cliente pregunta antes de venir (contrato 15). Lo lee Órbita; no sale en el PDF ni rehace nada. Vacío = no se sabe. */
export const CAMPOS_ATENCION = ['detalles', 'visita', 'pruebaManejo', 'soloContado', 'aire'] as const

export interface Unidad {
  placa: string
  precio: number
  agregado: string
  consulta?: RespuestaConsulta
  amt?: AmtConsulta // revisiones técnicas de la AMT Quito (solo con el servidor propio, que está en Ecuador)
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
  decirVendido: boolean // ¿Órbita les puede decir a los clientes que se vendió? Sin marcar, les dice que está reservado
  detalles: Detalle[]
  visita: '' | 'patio' | 'cita' | 'no' // ¿se puede ver?
  pruebaManejo: '' | 'si' | 'no'
  soloContado: '' | 'si' | 'no'
  aire: '' | 'funciona' | 'mantenimiento' | 'no' // aire acondicionado: enfría, hay que recargarlo, o no tiene (contrato 16)
  vendidoEl?: string // cuándo pasó a vendido: la pone el servidor (UTC); un teléfono no la cambia
  actualizado?: string
  edicion?: number // versión del registro en el servidor del negocio (la pone el servidor; sube con cada cambio)
  precioAnterior?: number // si el precio bajó: se muestra «Antes $X» en el PDF, WhatsApp y AutoPublicador
  // Lo pone el servidor en su actualización diaria cuando la deuda del SRI subió: cuánto era y cuándo se vio el cambio
  // (solo para el vendedor; se quita solo cuando la deuda baja o se paga)
  deudaAnterior?: { total: number; hasta: string }
  manual?: Partial<Record<CampoManual, string>> // correcciones del vendedor cuando las fuentes no traen el dato o lo traen mal
}

/** Datos de la ficha que el vendedor puede completar o corregir a mano (mandan sobre las fuentes oficiales). */
export type CampoManual = 'marca' | 'modelo' | 'anio' | 'cilindraje' | 'carroceria' | 'puertas' | 'traccion' | 'pais'
export const CAMPOS_MANUALES: { campo: CampoManual; nombre: string; ayuda: string; numerico?: boolean; soloCarro?: boolean }[] = [
  { campo: 'marca', nombre: 'Marca', ayuda: 'Chevrolet' },
  { campo: 'modelo', nombre: 'Modelo', ayuda: 'Aveo Family' },
  { campo: 'anio', nombre: 'Año', ayuda: '2012', numerico: true },
  { campo: 'cilindraje', nombre: 'Cilindraje', ayuda: '1.6 o 150 cc' },
  { campo: 'carroceria', nombre: 'Carrocería', ayuda: 'Sedán, SUV…' },
  { campo: 'puertas', nombre: 'Puertas', ayuda: '4', numerico: true, soloCarro: true },
  { campo: 'traccion', nombre: 'Tracción', ayuda: '4x2, 4x4…', soloCarro: true },
  { campo: 'pais', nombre: 'País de origen', ayuda: 'Ecuador, Japón…' },
]

/** ¿Es una moto (o cuadrón, tricimoto)? Lo que escribió el vendedor manda; si no, la clase oficial o el formato de la placa. */
export function esMoto(u: Unidad, oficiales = oficialesDe(u)): boolean {
  const escrito = u.manual?.carroceria?.trim()
  if (escrito) return TIPO_MOTO.test(escrito)
  return TIPO_MOTO.test(oficiales.carroceria) || PLACA_MOTO.test(u.placa)
}

/** Los datos que aplican a ese vehículo: una moto no tiene puertas ni tracción, y su «carrocería» es el tipo. */
export function camposDe(u: Unidad, oficiales = oficialesDe(u)) {
  const moto = esMoto(u, oficiales)
  return CAMPOS_MANUALES.filter((x) => !(moto && x.soloCarro))
    .map((x) => (moto && x.campo === 'carroceria' ? { ...x, nombre: 'Tipo', ayuda: 'Moto, scooter, enduro…' } : moto && x.campo === 'cilindraje' ? { ...x, ayuda: '150 o 370 (cc)' } : x))
}

/** «1,6» → «1.6 L»; «1600» → «1.6 L»; «150cc» o «150» → «150 cc» (nunca «150.0 L»). En motos, siempre cc: «370» → «370 cc».
 * Vacío si no parece un cilindraje. */
export function formatoCilindraje(s: string, moto = false): string {
  const t = s.trim().toLowerCase().replace(',', '.').replace(/\s+/g, '')
  if (!t) return ''
  const cc = t.match(/^(\d{2,4})c\.?c\.?$/)
  if (cc) return `${cc[1]} cc`
  const n = +t.replace(/(l|lts?|litros?)$/, '')
  if (!(n > 0)) return s.trim()
  if (moto) return `${Math.round(n < 10 ? n * 1000 : n)} cc` // «0.37» o «370» → 370 cc
  if (n >= 600) return `${(Math.round(n / 100) / 10).toFixed(1)} L` // 1600 → 1.6 L
  if (n >= 50) return `${Math.round(n)} cc` // 50–599: es cc (ningún motor tiene 370 litros)
  return `${n % 1 ? n : n.toFixed(1)} L`
}

export const UNIDAD_VACIA: Omit<Unidad, 'placa' | 'precio' | 'agregado'> = {
  version: '', kilometraje: '', color: '', transmision: '', combustible: '', destacados: '', deudas: 'aparte', negociable: true, estado: 'disponible',
  decirVendido: false, detalles: [], visita: '', pruebaManejo: '', soloContado: '', aire: '',
}

/** Cómo se llama cada dato en los avisos de conflicto y en la historia del vehículo. */
export const NOMBRES_CAMPO: Record<string, string> = {
  precio: 'Precio', precioAnterior: 'Precio anterior', kilometraje: 'Kilometraje', color: 'Color', transmision: 'Transmisión', combustible: 'Combustible',
  version: 'Versión', destacados: 'Puntos a favor', deudas: 'Valores pendientes', negociable: 'Negociable', estado: 'Estado', decirVendido: 'Se puede decir que se vendió', manual: 'Correcciones de la ficha',
  consulta: 'Datos oficiales', amt: 'Revisión técnica (AMT)', agregado: 'Fecha de alta', error: 'Consulta fallida',
  detalles: 'Detalles', visita: 'Se puede ver', pruebaManejo: 'Prueba de manejo', soloContado: 'Solo de contado', aire: 'Aire acondicionado', precioMinimo: 'Precio mínimo',
}

/** «Se les puede decir a los clientes que se vendió» solo vale en un vendido: si deja de estarlo vuelve a no, y un vehículo
 *  que no trae el dato (guardado antes, o de un servidor anterior) vale no. El servidor aplica la misma regla (con_decir_vendido). */
export const seDiceVendido = (u: Pick<Unidad, 'estado'> & Partial<Pick<Unidad, 'decirVendido'>>) => u.estado === 'vendido' && u.decirVendido === true

/** ¿Se ofrece? Solo lo disponible. Un reservado ya no se le vende a nadie más: se trata como un vendido en todo lo que se
 *  muestra, se comparte o se sugiere (lista, PDF, WhatsApp, por publicar, por completar). Conserva todos sus datos y en los
 *  indicadores sigue reservado: si la reserva se cae y pasa a Disponible, vuelve solo a todo (pedido del dueño, 2026-12-24).
 *  Vale también para las publicaciones del historial, que sin estado son disponibles. */
export const seOfrece = (x: { estado?: EstadoUnidad }) => (x.estado ?? 'disponible') === 'disponible'

export const esObjeto = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x)

/** Vehículo leído del teléfono o del servidor, con forma segura: un registro guardado por una versión anterior (o
 *  incompleto) nunca debe dejar en blanco el catálogo entero. Las fuentes que falten cuentan como «no encontrada». */
export function normalizarUnidad(u: Unidad): Unidad {
  const x: Unidad = { ...UNIDAD_VACIA, ...u }
  if (typeof x.precio !== 'number') x.precio = 0 // 0 = «sin precio»: se ve y se corrige; sin número la página se caía
  x.decirVendido = seDiceVendido(x)
  if (!Array.isArray(x.detalles)) x.detalles = []
  const c: unknown = x.consulta
  if (esObjeto(c)) {
    x.consulta = { ...c, sri: esObjeto(c.sri) ? c.sri : { encontrada: false }, atm: esObjeto(c.atm) ? c.atm : { encontrada: false } } as unknown as RespuestaConsulta
  } else if (c != null) {
    delete x.consulta
  }
  if (x.amt != null && !esObjeto(x.amt)) delete x.amt
  return x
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

/** ¿Por qué este texto NO sirve como precio? ('' = sirve). Letras («4.5OO») o un monto que no es de un vehículo («4.5» = $4,50). */
export function problemaPrecio(s: string): string {
  const t = s.replace(/\s|\$/g, '')
  if (!t) return ''
  if (/[^\d.,]/.test(t)) return 'Solo números: revisa que no haya letras (una «O» en vez de cero, por ejemplo).'
  const n = precioDeTexto(t)
  if (n > 0 && n < 100) return `¿$${n.toLocaleString('es-EC')}? Escribe el precio completo, por ejemplo 4.500 o 4500.`
  if (n > LIMITES.precioMaximo) return `¿$${n.toLocaleString('es-EC')}? Es demasiado alto: revisa los ceros.`
  return ''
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

/** La AMT sin las mediciones de cada prueba (el catálogo solo usa fechas, estados, kilometraje y defectos). */
export function recortarAmt(a: AmtConsulta): AmtConsulta {
  return { ...a, revisiones: (a.revisiones ?? []).map(({ mediciones: _m, ...r }) => r) }
}

/** Consulta completa de la unidad (SRI + ATM + AMT), para usar las funciones del informe. */
const consultaDe = (u: Unidad): RespuestaConsulta | undefined => (u.consulta ? { ...u.consulta, amt: u.amt } : undefined)

/** Fuentes oficiales que respondieron con datos de este vehículo, en orden: ['SRI', 'ATM', 'AMT']. */
export const fuentesDe = (u: Unidad): string[] => { const c = consultaDe(u); return c ? fuentesConDatos(c).map((f: Fuente) => NOMBRE_FUENTE[f]) : [] }

/** «SRI», «SRI y ATM», «SRI, ATM y AMT» (con artículo opcional: «el SRI, la ATM y la AMT»). */
export function listaFuentes(f: string[], conArticulo = false): string {
  const n = conArticulo ? f.map((x) => (x === 'SRI' ? `el ${x}` : `la ${x}`)) : f
  return n.length > 1 ? `${n.slice(0, -1).join(', ')} y ${n.at(-1)}` : n[0] ?? ''
}

/** Revisión técnica más reciente presentada (AMT Quito primero; si no, ATM Guayaquil). */
export function ultimaRevision(u: Unidad): { fecha: string; estado: string; fuente: string; km: number | null } | null {
  const q = u.amt?.encontrada ? (u.amt.revisiones ?? []).find((r) => r.fecha) : undefined
  if (q?.fecha) return { fecha: q.fecha, estado: q.estado, fuente: 'AMT Quito', km: q.kilometraje }
  const g = u.consulta?.atm.encontrada ? u.consulta.atm.revisiones?.[0] : undefined
  return g ? { fecha: g.fecha, estado: g.estado, fuente: 'ATM Guayaquil', km: null } : null
}

/** Avisos para el VENDEDOR (no salen en el PDF): odómetro que bajó, revisión no presentada o con defectos graves. */
export function alertasDe(u: Unidad): string[] {
  const a: string[] = []
  const k = kilometraje(u.amt)
  for (const x of k.retrocesos) a.push(`El kilometraje bajó de ${kmTexto(x.antes.km)} (${fecha(x.antes.fecha)}) a ${kmTexto(x.despues.km)} (${fecha(x.despues.fecha)}).`)
  const revs = u.amt?.encontrada ? u.amt.revisiones ?? [] : []
  const pendiente = resumenRtv(u.amt)?.pendiente // la misma regla que la consulta de placas (RC-24)
  if (pendiente) a.push(`No se presentó a la revisión técnica que vencía el ${fecha(pendiente.vence)}.`)
  const hecha = revs.find((r) => r.fecha)
  const graves = (hecha?.defectos ?? []).filter((d) => /GRAVE|PELIGRO/i.test(d.resultado))
  if (hecha && graves.length && !/APROB/i.test(hecha.estado)) a.push(`Última revisión técnica «${estadoRtv(hecha.estado)}» con defectos graves: ${graves.map((d) => d.elemento.toLowerCase()).join(', ')}.`)
  const deuda = u.consulta?.sri.encontrada ? valoresPendientes(u.consulta.sri).total : 0
  if (u.deudaAnterior && deuda > u.deudaAnterior.total)
    a.push(`La deuda en el SRI subió de ${dinero(u.deudaAnterior.total)} a ${dinero(deuda)} (visto el ${fecha(u.deudaAnterior.hasta)} en la actualización diaria).`)
  for (const d of diferenciasDe(u)) a.push(`${d.nombre}: escribiste «${d.tuyo}» y la fuente oficial dice «${d.oficial}». Se usa lo tuyo en todas partes; si prefieres la oficial, toca «Oficial» junto a ese dato.`)
  const km = +u.kilometraje.replace(/\D/g, '')
  if (km && k.ultima && km < k.ultima.km) a.push(`Escribiste ${kmTexto(km)}, pero la revisión técnica de ${fecha(k.ultima.fecha)} registró ${kmTexto(k.ultima.km)}.`)
  return a
}

/** Relación con el historial de AutoPublicador (misma placa): completa lo que el catálogo no tiene escrito. */
export function completarConHistorial(u: Unidad, pubs: Publicacion[]): Unidad {
  const p = pubs.find((x) => normalizarPlaca(x.placa ?? '') === u.placa)
  if (!p) return u
  const v = p.vehiculo
  // Los datos de la ficha que el vendedor escribió o corrigió en AutoPublicador completan lo que las fuentes no trajeron
  // (lo investigado en Wikipedia o Google no: puede ser de otra versión del modelo)
  const o = oficialesDe(u)
  const manual = { ...u.manual }
  for (const [c, k] of MAPA_MANUAL) {
    const origen = p.origenes?.[k]
    if (!manual[c]?.trim() && !o[c] && v[k] && origen !== 'wikipedia' && origen !== 'google') manual[c] = String(v[k])
  }
  return { ...u, version: u.version || v.version, kilometraje: u.kilometraje || v.kilometraje, color: u.color || v.color,
    transmision: u.transmision || v.transmision, combustible: u.combustible || v.combustible, manual }
}

/** Dato corregible del catálogo ↔ campo del vehículo en AutoPublicador. */
export const MAPA_MANUAL: [CampoManual, 'marca' | 'modelo' | 'anio' | 'motor' | 'carroceria' | 'puertas' | 'traccion' | 'procedencia'][] = [
  ['marca', 'marca'], ['modelo', 'modelo'], ['anio', 'anio'], ['cilindraje', 'motor'], ['carroceria', 'carroceria'], ['puertas', 'puertas'], ['traccion', 'traccion'], ['pais', 'procedencia'],
]


export interface Ficha {
  marca: string
  modelo: string
  version: string
  anio: string
  moto: boolean // moto, cuadrón o tricimoto: cilindraje en cc, sin puertas ni tracción
  datos: [string, string][] // ficha técnica en orden, solo lo que hay
}

/** Lo que dicen las fuentes oficiales de los datos corregibles (se muestra como sugerencia junto a cada campo). */
/** Lo que la interpretación del SRI dice de un campo (la primera opción si hay varias), para las funciones de abajo. */
function datoInterpretado(r: RespuestaConsulta | undefined) {
  const h = r ? interpretacion(r)?.hallazgos ?? [] : []
  return (campo: string) => { const x = h.find((y) => y.campo === campo); return x ? x.opciones?.[0] ?? x.valor : '' }
}

export function oficialesDe(u: Unidad): Record<CampoManual, string> {
  const r = u.consulta
  const b = r?.sri.encontrada ? r.sri.base ?? {} : {}
  const t = r?.atm.encontrada ? r.atm : undefined
  const marcaCruda = String(b.descripcionMarca ?? t?.marca ?? '').trim()
  const de = datoInterpretado(r)
  const motor = de('motor')
  const q = u.amt?.encontrada ? u.amt.vehiculo : undefined
  return {
    marca: ALIAS_MARCA[marcaCruda.toLowerCase()] ?? titulo(marcaCruda),
    modelo: de('modelo') || titulo(t?.modelo ?? ''), // la misma lectura que usan los títulos (RC-37)
    anio: String(b.anioAuto ?? t?.anio ?? '').match(/\d{4}/)?.[0] ?? '',
    cilindraje: !motor ? '' : /cc/i.test(motor) ? motor : `${motor} L`,
    carroceria: de('carroceria') || tipoAmt(q?.tipo, q?.subtipo).clase,
    puertas: de('puertas'),
    traccion: de('traccion'),
    pais: titulo(b.descripcionPais),
  }
}

/** La versión: la que escribió el vendedor o, si no hay o la oficial dice lo mismo y algo más («CS» y «Steed CS»), la oficial:
 *  gana la más completa. Sin repetir palabras del modelo. */
export function versionDe(u: Unidad, modelo = valorFicha(u, 'modelo')): string {
  const oficial = datoInterpretado(u.consulta)('version'), palabras = plano(oficial).split(/\s+/)
  return versionSinRepetir(modelo, plano(u.version).split(/\s+/).filter(Boolean).every((w) => palabras.includes(w)) ? oficial : u.version.trim())
}

/** El kilometraje de la revisión técnica, solo si es creíble: si alguna vez bajó no se muestra (a nadie: ni PDF ni títulos). */
export function odometroDe(u: Unidad) {
  const k = kilometraje(u.amt)
  return k.retrocesos.length ? undefined : k.ultima
}

/** Lo que escribió el vendedor y no coincide con la fuente oficial: vale lo suyo, pero se le muestra para que lo revise. */
export function diferenciasDe(u: Unidad): { nombre: string; tuyo: string; oficial: string }[] {
  const o = oficialesDe(u), igual = (s: string) => plano(s).replace(/[^a-z0-9]/g, '')
  return CAMPOS_MANUALES.filter((x) => x.campo !== 'carroceria').flatMap((x) => { // la oficial es genérica («Automóvil liviano»)
    const tuyo = u.manual?.[x.campo]?.trim() ? valorFicha(u, x.campo, o) : '', oficial = o[x.campo]
    if (!tuyo || !oficial) return []
    // Un cilindraje que el SRI no registra es un cálculo (impuesto ambiental o nombre del modelo): no le discute al vendedor
    if (x.campo === 'cilindraje' && !u.consulta?.sri.base?.cilindraje) return []
    const a = igual(tuyo), b = igual(oficial)
    return a === b || (x.campo === 'modelo' && (a.includes(b) || b.includes(a))) ? [] : [{ nombre: x.nombre, tuyo, oficial }]
  })
}

/** Valor final de un dato corregible: lo escrito por el vendedor manda; si no escribió nada, el de las fuentes. */
export function valorFicha(u: Unidad, campo: CampoManual, oficiales = oficialesDe(u)): string {
  const m = u.manual?.[campo]?.trim()
  if (!m) return campo === 'cilindraje' && oficiales.cilindraje && esMoto(u, oficiales) ? formatoCilindraje(oficiales.cilindraje.replace(/\s*L$/, ''), true) : oficiales[campo]
  if (campo === 'cilindraje') return formatoCilindraje(m, esMoto(u, oficiales))
  if (campo === 'anio') return m.match(/\d{4}/)?.[0] ?? ''
  return campo === 'marca' || campo === 'modelo' ? m : m.charAt(0).toLocaleUpperCase('es') + m.slice(1)
}

/** Datos importantes que no tiene ninguna fuente ni escribió el vendedor (para pedirlos en el editor). */
export function faltantesDe(u: Unidad): string[] {
  const o = oficialesDe(u)
  const falta: string[] = []
  for (const c of CAMPOS_MANUALES.filter((x) => ['marca', 'modelo', 'anio', 'cilindraje', 'carroceria'].includes(x.campo))) if (!valorFicha(u, c.campo, o)) falta.push(c.nombre.toLowerCase())
  if (!u.kilometraje && !odometroDe(u)) falta.push('kilometraje')
  if (!esMoto(u, o)) { // una moto con placa es a gasolina y su caja no se pregunta
    if (!u.transmision) falta.push('transmisión')
    if (!u.combustible) falta.push('combustible')
  }
  if (!u.color) falta.push('color')
  return falta
}

/** Ficha técnica: lo corregido por el vendedor, luego el SRI (más completo) y la ATM/AMT como respaldo. */
export function fichaDe(u: Unidad): Ficha {
  const r = u.consulta
  const b = r?.sri.encontrada ? r.sri.base ?? {} : {}
  const o = oficialesDe(u)
  const val = (c: CampoManual) => valorFicha(u, c, o)
  const de = datoInterpretado(r)
  const marca = val('marca'), modelo = val('modelo'), anio = val('anio'), version = versionDe(u, modelo)
  const km = u.kilometraje.replace(/\D/g, '')
  const odometro = odometroDe(u) // el de la última revisión técnica, si el vendedor no escribió otro
  const pagado = String(b.ultimoAnioPagado ?? '').match(/\d{4}/)?.[0] ?? ''
  const rev = ultimaRevision(u)
  const rt = resumenRtv(u.amt)
  const uso = odometro ? kilometraje(u.amt).porAnio : null
  const moto = esMoto(u, o)
  const datos: [string, string][] = [
    ['Marca', marca], ['Modelo', modelo], ['Versión', version], ['Año', anio], ['Cilindraje', val('cilindraje')],
    ['Kilometraje', km ? kmTexto(+km) : odometro ? `${kmTexto(odometro.km)} (RTV ${odometro.fecha.slice(5, 7)}/${odometro.fecha.slice(0, 4)})` : ''],
    ['Transmisión', moto ? '' : u.transmision || de('transmision')], ['Combustible', u.combustible || (moto ? COMBUSTIBLE_MOTO : '')], ['Color', u.color || de('color')], ['Matrícula pagada hasta', pagado],
    ['Revisión técnica', rev ? `${estadoRtv(rev.estado)} · ${fecha(rev.fecha)}` : ''], ['RTV vigente hasta', rt?.vigenteHasta ? fecha(rt.vigenteHasta) : ''],
    // Una moto no tiene puertas ni tracción, y su carrocería es el tipo (moto, scooter, enduro…)
    ['Uso promedio', uso ? `${kmTexto(uso)} por año` : ''], [moto ? 'Tipo' : 'Carrocería', val('carroceria')],
    ['Puertas', moto ? '' : val('puertas')], ['Tracción', moto ? '' : val('traccion')],
    ['País de origen', val('pais')], ['Placa', u.placa],
    // Tal como los entrega la AMT (la fuente oficial solo muestra el inicio y el final): el cliente los compara con el vehículo
    ['Chasis (AMT)', u.amt?.encontrada ? u.amt.vehiculo?.chasis ?? '' : ''], ['Motor n.º (AMT)', u.amt?.encontrada ? u.amt.vehiculo?.motor ?? '' : ''],
  ]
  return { marca, modelo, version, anio, moto, datos: datos.filter(([, v]) => v) }
}

export interface Cuentas {
  precio: number
  pendientes: number
  rubros: { nombre: string; valor: number }[]
  totalAlDia: number // lo que paga el comprador para tenerlo al día
  consultado: boolean // hay datos del SRI
  sinConfirmar: boolean // el SRI respondió pero NO se pudieron consultar sus valores pendientes: nunca «sin deudas»
}

export function cuentasDe(u: Unidad): Cuentas {
  const sri = u.consulta?.sri
  if (!sri?.encontrada) return { precio: u.precio, pendientes: 0, rubros: [], totalAlDia: u.precio, consultado: false, sinConfirmar: false }
  if (deudasSinConfirmar(sri)) return { precio: u.precio, pendientes: 0, rubros: [], totalAlDia: u.precio, consultado: true, sinConfirmar: true }
  const v = valoresPendientes(sri)
  const rubros = v.rubros.map((x) => {
    const anios = x.anioDesdePago && x.anioHastaPago && x.anioDesdePago !== x.anioHastaPago ? ` ${x.anioDesdePago}–${x.anioHastaPago}` : x.anioHastaPago ? ` ${x.anioHastaPago}` : ''
    return { nombre: `${titulo(x.descripcionRubro)}${anios}`, valor: +(x.valorRubro ?? 0) || 0 }
  })
  const pendientes = Math.round(v.total * 100) / 100
  return { precio: u.precio, pendientes, rubros, totalAlDia: u.deudas === 'incluidas' ? u.precio : Math.round((u.precio + pendientes) * 100) / 100, consultado: true, sinConfirmar: false }
}

/** Razones del precio: solo hechos (datos oficiales y lo que escribió el vendedor), nada inventado. */
export function razonesDe(u: Unidad, c = cuentasDe(u)): string[] {
  const r = u.destacados.split('\n').map((l) => l.trim().replace(/^[-•·*]\s*/, '')).filter(Boolean)
  if (c.consultado && !c.sinConfirmar) {
    if (c.pendientes <= 0) r.push('Sin valores pendientes en el SRI.')
    else if (u.deudas === 'incluidas') r.push(`El precio ya incluye los valores pendientes en el SRI (${dinero(c.pendientes)}).`)
  }
  const con = consultaDe(u)
  const f = fuentesDe(u)
  if (con && nivelDeVerificacion(con) === 'verificada') r.push(`Marca, modelo y año verificados en ${f.length} fuentes oficiales: ${listaFuentes(f)}.`)
  const rev = ultimaRevision(u)
  const rt = resumenRtv(u.amt)
  if (rt?.vigenteHasta && rev) r.push(`Revisión técnica vigente hasta el ${fecha(rt.vigenteHasta)} (${estadoRtv(rev.estado).toLowerCase()} el ${fecha(rev.fecha)}, ${rev.fuente}).`)
  else if (rev && /APROB/i.test(rev.estado)) r.push(`Revisión técnica aprobada el ${fecha(rev.fecha)} (${rev.fuente}).`)
  const k = kilometraje(u.amt)
  if (k.ultima && !k.retrocesos.length) r.push(`Kilometraje registrado en la revisión técnica: ${kmTexto(k.ultima.km)} (${fecha(k.ultima.fecha)})${k.porAnio ? `, unos ${kmTexto(k.porAnio)} por año` : ''}.`)
  if (rt && rt.presentadas >= 2) r.push(`${rt.presentadas} revisiones técnicas presentadas en Quito desde ${rt.desde}.`)
  const pagado = String(con?.sri.base?.ultimoAnioPagado ?? '').match(/\d{4}/)?.[0]
  if (pagado) r.push(`Matrícula pagada hasta ${pagado}.`)
  const desde = con?.sri.resumenPagos?.primerPago?.slice(0, 4)
  if (desde) r.push(`Historial de pagos en el SRI desde ${desde}.`)
  return r
}

export type TipoVehiculo = 'todos' | 'carros' | 'motos'
export interface Filtro { texto: string; desde: string; hasta: string; anioDesde: string; sinDeudas: boolean; verNoDisponibles: boolean; tipo?: TipoVehiculo }
export const FILTRO_VACIO: Filtro = { texto: '', desde: '', hasta: '', anioDesde: '', sinDeudas: false, verNoDisponibles: false, tipo: 'todos' }
/** Lo que se ve al abrir el catálogo y al quitar filtros: la sección de carros (pedido del dueño, 2026-12-16). Sin filtro = FILTRO_VACIO. */
export const FILTRO_INICIAL: Filtro = { ...FILTRO_VACIO, tipo: 'carros' }

export function filtrar(lista: Unidad[], f: Filtro): Unidad[] {
  const palabras = plano(f.texto).split(/\s+/).filter(Boolean)
  return lista.filter((u) => {
    if (!f.verNoDisponibles && !seOfrece(u)) return false
    if (f.tipo === 'motos' && !esMoto(u)) return false
    if (f.tipo === 'carros' && esMoto(u)) return false
    if (f.desde && u.precio < precioDeTexto(f.desde)) return false
    if (f.hasta && u.precio > precioDeTexto(f.hasta)) return false
    const ficha = fichaDe(u)
    if (f.anioDesde && +(ficha.anio || 0) < +f.anioDesde) return false
    if (f.sinDeudas) { const c = cuentasDe(u); if (c.pendientes > 0 || !c.consultado || c.sinConfirmar) return false } // solo lo confirmado
    const texto = plano(`${u.placa} ${ficha.marca} ${ficha.modelo} ${ficha.version} ${ficha.anio} ${u.color}`)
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


export const nombreCorto = (u: Unidad) => { const f = fichaDe(u); return [f.marca, f.modelo, f.version, f.anio].filter(Boolean).join(' ') || u.placa }

/** Un vehículo para la «Feria de vehículos» (publicación general): nombre, motor, año y precio, sin la placa. */
export function itemFeria(u: Unidad): ItemFeria {
  const o = oficialesDe(u), f = fichaDe(u)
  const carroceria = valorFicha(u, 'carroceria', o)
  return {
    nombre: [f.marca, f.modelo, f.version].filter(Boolean).join(' ') || 'Vehículo', motor: valorFicha(u, 'cilindraje', o), anio: f.anio,
    precio: u.precio, precioAnterior: u.precioAnterior, negociable: u.negociable,
    tipo: f.moto ? 'moto' : /camioneta|pick ?up|doble cabina|cabina simple/i.test(carroceria) ? 'camioneta' : 'carro',
  }
}

/** Texto del catálogo para WhatsApp: una línea por vehículo, en el orden elegido. */
export function textoWhatsApp(lista: Unidad[], contacto: { telefono: string; ubicacion?: string }, negocio: string): string {
  const l = [`*${negocio.toUpperCase()}* · Vehículos disponibles`, '']
  lista.forEach((u, i) => {
    const c = cuentasDe(u)
    const extra = !c.consultado || c.sinConfirmar ? '' : c.pendientes <= 0 ? ' · sin valores pendientes'
      : u.deudas === 'incluidas' ? ' (incluye los valores pendientes)' : ` + ${dinero(c.pendientes)} de valores pendientes en el SRI`
    const antes = (u.precioAnterior ?? 0) > u.precio ? ` (antes ~${precio(u.precioAnterior!)}~)` : ''
    l.push(`${i + 1}. ${nombreCorto(u)} — *${precio(u.precio)}*${antes}${extra}`)
  })
  const fuentes = [...new Set(lista.flatMap(fuentesDe))].sort((a, b) => ['SRI', 'ATM', 'AMT'].indexOf(a) - ['SRI', 'ATM', 'AMT'].indexOf(b))
  if (fuentes.length) l.push('', `Datos verificados en ${listaFuentes(fuentes, true)}.`)
  // Solo el sector, nunca la dirección exacta: se da al agendar la visita, así el cliente escribe y el vendedor sabe que vino por él
  if (contacto.ubicacion) l.push(`📍 ${contacto.ubicacion}`)
  if (contacto.telefono) l.push(`📞 ${contacto.telefono} · escríbeme para agendar tu visita y prueba de manejo`)
  return l.join('\n')
}

/** Publicaciones del historial que se pueden traer al catálogo, con su id (para traerlas de a una o borrarlas del historial). */
export function candidatosHistorial(pubs: Publicacion[], ya: Unidad[]): { id: string; titulo: string; fecha: string; unidad: Unidad }[] {
  const hay = new Set(ya.map((u) => u.placa))
  const nuevas: { id: string; titulo: string; fecha: string; unidad: Unidad }[] = []
  for (const p of pubs) {
    const placa = normalizarPlaca(p.placa ?? '')
    const precio = +(p.vehiculo.precio || 0)
    if (!placaValida(placa) || !(precio > 0) || hay.has(placa) || !seOfrece(p)) continue
    hay.add(placa)
    const v = p.vehiculo
    nuevas.push({ id: p.id, titulo: [v.marca, v.modelo, v.anio].filter(Boolean).join(' ') || p.titulo, fecha: p.fecha, unidad: {
      ...UNIDAD_VACIA, placa, precio, agregado: new Date().toISOString(), negociable: v.negociable,
      version: v.version, kilometraje: v.kilometraje, color: v.color, transmision: v.transmision, combustible: v.combustible,
    } })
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

// ── Para Órbita: el catálogo general y las fichas en PDF (ParaOrbita.tsx) ──

/** placa:precio:estado de los vehículos que SALEN en ese PDF, como la calcula el servidor (servidor.py, firma_pdf): el general vence
 *  solo si cambia algo que sale en él (un carro disponible, su precio o uno nuevo); una moto, un vendido o un reservado, no. */
export const firmaDe = (unidades: Pick<Unidad, 'placa' | 'precio' | 'estado'>[]) =>
  unidades.map((u) => `${u.placa}:${Math.round(Number(u.precio) || 0)}:${u.estado || 'disponible'}`).sort().join(',')

const NO_SE_VE = new Set(contrato.noSeVeEnElPdf)
/** Para JSON.stringify: deja fuera lo que cambia sin que se note (y de la fecha de consulta, solo el día, que es lo que se
 *  escribe). Sin esto, la actualización diaria del SRI hacía rehacer el catálogo entero por cada vehículo, idéntico. */
export const soloLoQueSeVe = (k: string, v: unknown) => (NO_SE_VE.has(k) ? undefined : k === 'consultado' ? String(v).slice(0, 10) : v)

/** Los del catálogo general: lo que se ve al abrir el catálogo (carros disponibles), por precio. */
export const delGeneral = (unidades: Unidad[]) => ordenar(filtrar(unidades, FILTRO_INICIAL), 'precio')
