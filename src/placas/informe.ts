// Consulta de placas: convierte la respuesta del servidor (/consulta/PLACA: SRI + ATM Guayaquil) en un informe:
// verificación cruzada entre fuentes, valores pendientes, historial y texto listo para copiar.
// Solo datos del VEHÍCULO: el servidor ya quita cualquier dato del propietario.
import { ALIAS_MARCA } from '../dominio/catalogo'
import { interpretarSri, SRI_PAGINA, type BaseSri, type ComponentesSri, type DetallePagoSri, type PagoSri, type ResumenPagosSri, type RubroSri } from '../servicios/placa'
import type { LineaIacv } from '../dominio/impuestoAmbiental'
import type { Hallazgo, Investigacion } from '../servicios/investigador'
import { dinero, km } from '../dominio/formato'

export interface SriConsulta {
  encontrada: boolean
  error?: string
  registrada?: string
  base?: BaseSri & { numeroPlaca?: string; numeroCamvCpn?: string; fechaCompraRegistro?: string; mensajeMotivoAuto?: string }
  rubros?: RubroSri[]
  pagos?: PagoSri[]
  componentes?: ComponentesSri[]
  detallesPago?: DetallePagoSri[]
  planExcepcional?: Record<string, unknown>[]
  resumenPagos?: ResumenPagosSri
  impuestoAmbiental?: LineaIacv[]
  /** Partes que NO se pudieron consultar (p. ej., «rubros»): nunca se informan como «no hay». */
  incompleto?: string[]
}
export interface RevisionAtm { observacion: string; fecha: string; estado: string; revision: number | null }
export interface AtmConsulta { encontrada: boolean; error?: string; registrada?: string; marca?: string; modelo?: string; anio?: string; revisiones?: RevisionAtm[]; desde?: number; hasta?: number }
/** Medición de la revisión técnica de la AMT (defecto = no salió «OK»). */
export interface MedicionAmt { tipo: string; elemento: string; resultado: string; defecto: boolean; valor: string | null; nota: string | null }
export interface RevisionAmt { fecha: string | null; vence: string | null; estado: string; centro: string | null; intento: number | null; kilometraje: number | null; certificado: string | null; pruebas: number; defectos: MedicionAmt[]; mediciones?: MedicionAmt[] }
export interface AmtConsulta {
  encontrada: boolean
  error?: string
  registrada?: string
  vehiculo?: { marca: string | null; modelo: string | null; anio: string | null; tipo: string | null; subtipo: string | null; placaAnterior: string | null; chasis: string | null; motor: string | null }
  revisiones?: RevisionAmt[]
}
/** `amt` llega aparte (ruta /amt): undefined = no se pudo consultar. */
export interface RespuestaConsulta { placa: string; consultado: string; sri: SriConsulta; atm: AtmConsulta; amt?: AmtConsulta }

export type Fuente = 'sri' | 'atm' | 'amt'
export const NOMBRE_FUENTE: Record<Fuente, string> = { sri: 'SRI', atm: 'ATM', amt: 'AMT' }
export type EstadoDato = 'coincide' | 'difiere' | 'una-fuente'
export interface Comparacion { dato: string; valores: Partial<Record<Fuente, string>>; estado: EstadoDato }
export type Nivel = 'verificada' | 'revisar' | 'una-fuente' | 'no-encontrada'

const limpio = (s?: string | number | null) => String(s ?? '').normalize('NFD').replace(/\p{M}/gu, '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim()
const marcaCanonica = (s?: string) => limpio(ALIAS_MARCA[String(s ?? '').trim().toLowerCase()] ?? s)

/**
 * ATM corta el modelo a unos 15 caracteres («GRAND VITARA 2.» frente a «GRAND VITARA 2.0L 5P STD TM 4X2» del SRI):
 * coinciden si uno empieza por el otro, palabra a palabra (la última palabra de ATM puede estar cortada).
 */
export function mismoModelo(sri?: string, atm?: string): boolean {
  const a = limpio(sri).split(' ').filter(Boolean)
  const b = limpio(atm).split(' ').filter(Boolean)
  if (!a.length || !b.length) return false
  const [corto, largo] = a.join(' ').length <= b.join(' ').length ? [a, b] : [b, a]
  return corto.every((w, i) => (i === corto.length - 1 ? (largo[i] ?? '').startsWith(w) : largo[i] === w))
}

/** Fuentes que respondieron con datos de la placa. */
export function fuentesConDatos(r: RespuestaConsulta): Fuente[] {
  return (['sri', 'atm', 'amt'] as Fuente[]).filter((f) => r[f]?.encontrada)
}

/** Compara marca, modelo y año entre el SRI, la ATM (Guayaquil) y la AMT (Quito). */
export function compararFuentes(r: RespuestaConsulta): Comparacion[] {
  const b = r.sri.encontrada ? r.sri.base ?? {} : {}
  const t = r.atm.encontrada ? r.atm : ({} as AtmConsulta)
  const q = r.amt?.encontrada ? r.amt.vehiculo ?? null : null
  const anio = (x: unknown) => String(x ?? '').match(/\d{4}/)?.[0] ?? ''
  const filas: [string, Partial<Record<Fuente, string>>, (x: string, y: string) => boolean][] = [
    ['Marca', { sri: String(b.descripcionMarca ?? ''), atm: t.marca ?? '', amt: q?.marca ?? '' }, (x, y) => marcaCanonica(x) === marcaCanonica(y)],
    ['Modelo', { sri: String(b.descripcionModelo ?? ''), atm: t.modelo ?? '', amt: q?.modelo ?? '' }, mismoModelo],
    ['Año', { sri: anio(b.anioAuto), atm: anio(t.anio), amt: anio(q?.anio) }, (x, y) => x === y],
  ]
  return filas.map(([dato, crudos, igual]) => {
    const valores = Object.fromEntries(Object.entries(crudos).filter(([, v]) => v)) as Partial<Record<Fuente, string>>
    const v = Object.values(valores) as string[]
    const estado: EstadoDato = v.length < 2 ? 'una-fuente' : v.every((x, i) => v.slice(i + 1).every((y) => igual(x, y))) ? 'coincide' : 'difiere'
    return { dato, valores, estado }
  }).filter((c) => Object.keys(c.valores).length)
}

export function nivelDeVerificacion(r: RespuestaConsulta, c = compararFuentes(r)): Nivel {
  const n = fuentesConDatos(r).length
  if (!n) return 'no-encontrada'
  if (n === 1) return 'una-fuente'
  return c.some((x) => x.estado === 'difiere') ? 'revisar' : 'verificada'
}

export function textoNivel(r: RespuestaConsulta, nivel = nivelDeVerificacion(r)): { titulo: string; texto: string } {
  const f = fuentesConDatos(r).map((x) => NOMBRE_FUENTE[x])
  const lista = f.length > 1 ? `${f.slice(0, -1).join(', ')} y ${f.at(-1)}` : f[0]
  return {
    verificada: { titulo: `Datos verificados en ${f.length} fuentes oficiales`, texto: `Marca, modelo y año coinciden entre ${lista}.` },
    revisar: { titulo: 'Las fuentes no coinciden', texto: `Hay datos distintos entre ${lista}: revisa la matrícula física antes de comprar o publicar.` },
    'una-fuente': { titulo: 'Datos de una sola fuente', texto: `Solo ${lista} respondió con datos de esta placa.` },
    'no-encontrada': { titulo: 'Placa no encontrada', texto: 'Ninguna fuente oficial tiene registrada esta placa.' },
  }[nivel]
}

// ── Revisión técnica: textos con buen formato (los mismos en la consulta, el catálogo y el PDF) ──

const ACENTOS: Record<string, string> = { AUTOMOVIL: 'automóvil', CAMION: 'camión', MOTOCICLETA: 'motocicleta', VEHICULO: 'vehículo', OMNIBUS: 'ómnibus', TRICIMOTO: 'tricimoto', CUADRON: 'cuadrón' }
const oracion = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s)

/** «APROBADO» → «Aprobada», «NO SE PRESENTÓ» → «No se presentó» (la revisión técnica es femenina). */
export function estadoRtv(estado?: string | null): string {
  const e = String(estado ?? '').trim().toUpperCase()
  const fijo: Record<string, string> = { APROBADO: 'Aprobada', APROBADA: 'Aprobada', RECHAZADO: 'Rechazada', RECHAZADA: 'Rechazada', EXONERADO: 'Exonerada', EXONERADA: 'Exonerada', CONDICIONAL: 'Condicional' }
  return fijo[e] ?? oracion(e.toLowerCase())
}

/** «LIVIANO» + «AUTOMOVIL 4 TIEMPOS» → { clase: «Automóvil liviano», motor: «4 tiempos» }. */
export function tipoAmt(tipo?: string | null, subtipo?: string | null): { clase: string; motor: string } {
  const sub = String(subtipo ?? '').toUpperCase()
  const motor = sub.match(/(\d)\s*TIEMPOS/)?.[1]
  const base = sub.replace(/\d\s*TIEMPOS/, '').trim().split(/\s+/).filter(Boolean).map((w) => ACENTOS[w] ?? w.toLowerCase()).join(' ')
  const t = String(tipo ?? '').trim().toLowerCase()
  const clase = [base, t && !base.includes(t) ? t : ''].filter(Boolean).join(' ')
  return { clase: oracion(clase), motor: motor ? `${motor} tiempos` : '' }
}

/** «CENTRO LIV.SAN ISIDRO DEL INCA» → «Centro Liv. San Isidro del Inca». */
/**
 * La AMT de Quito solo atiende de lunes a viernes de 7:00 a 22:00 (hora de Ecuador, UTC−5 todo el año); fuera de ese
 * horario rechaza la consulta. Devuelve null si está abierta o, si está cerrada, cuándo vuelve a abrir (AUD-38).
 */
export function amtCerrada(ahora = new Date()): string | null {
  const ec = new Date(ahora.getTime() - 5 * 3600_000) // la hora de Ecuador leída con getUTC*
  const dia = ec.getUTCDay(), hora = ec.getUTCHours()
  const habil = dia >= 1 && dia <= 5
  if (habil && hora >= 7 && hora < 22) return null
  if (habil && hora < 7) return 'hoy a las 7:00'
  // Después de las 22:00 o en fin de semana: el siguiente día hábil
  const siguiente = dia === 5 || dia === 6 || dia === 0 ? 'el lunes' : 'mañana'
  return `${siguiente} a las 7:00`
}

export const centroRtv = (c?: string | null) => String(c ?? '').replace(/\.(?=\S)/g, '. ').toLowerCase()
  .replace(/(^|\s)(\p{L})/gu, (_, a, b) => a + b.toUpperCase()).replace(/(?<=\s)(De|Del|La|Las|Los|Y|En)(?=\s)/g, (m) => m.toLowerCase())
  .replace(/\b(Matriculacion|Via|Revision)\b/g, (m) => ({ Matriculacion: 'Matriculación', Via: 'Vía', Revision: 'Revisión' })[m] ?? m) // la AMT escribe sin tildes

export interface ResumenRtv {
  presentadas: number
  noPresentadas: number
  desde: string | null // año de la primera revisión registrada
  ultima: { fecha: string; estado: string; centro: string; vence: string | null } | null // última PRESENTADA
  vigenteHasta: string | null // si la revisión del período actual está aprobada o exonerada y no ha vencido
  pendiente: { vence: string } | null // el último período YA VENCIDO no se presentó
  porPresentar: { vence: string } | null // el período actual aún no se presenta, pero su plazo no ha terminado
}

/**
 * ¿Ya terminó el plazo de esa revisión? La AMT lista el período en curso sin fecha de presentación (y con estado «NO SE
 * PRESENTÓ») antes de que venza: se avisaba «no se presentó a la que vencía el 31/12/2026» en diciembre de 2026 (RC-24).
 */
export function plazoVencido(vence: string | null | undefined, hoy = new Date()): boolean {
  if (!vence) return false
  const dia = new Date(hoy); dia.setHours(0, 0, 0, 0)
  return Date.parse(`${vence}T23:59:59`) < dia.getTime()
}

/** Resumen de la revisión técnica en Quito: ¿está vigente?, ¿cuántas se presentaron?, ¿desde cuándo? Es la ÚNICA regla:
 *  la consulta de placas, el informe, los avisos y las alertas del catálogo la usan. */
export function resumenRtv(amt?: AmtConsulta, hoy = new Date()): ResumenRtv | null {
  const revs = amt?.encontrada ? amt.revisiones ?? [] : []
  if (!revs.length) return null
  const hechas = revs.filter((r) => r.fecha)
  const u = hechas[0]
  const reciente = revs[0]
  const vigente = reciente.fecha && /APROB|EXONER/i.test(reciente.estado) && reciente.vence && !plazoVencido(reciente.vence, hoy)
  // El período más reciente que ya se cerró (se presentó o terminó su plazo): si no tiene fecha, quedó sin presentar
  const cerrado = revs.find((r) => r.fecha || plazoVencido(r.vence, hoy))
  const anios = revs.map((r) => (r.fecha ?? r.vence ?? '').slice(0, 4)).filter(Boolean).sort()
  return {
    presentadas: hechas.length, noPresentadas: revs.filter((r) => !r.fecha && plazoVencido(r.vence, hoy)).length, desde: anios[0] ?? null,
    ultima: u ? { fecha: u.fecha!, estado: estadoRtv(u.estado), centro: centroRtv(u.centro), vence: u.vence } : null,
    vigenteHasta: vigente ? reciente.vence : null,
    pendiente: cerrado && !cerrado.fecha && cerrado.vence ? { vence: cerrado.vence } : null,
    porPresentar: !reciente.fecha && reciente.vence && !plazoVencido(reciente.vence, hoy) ? { vence: reciente.vence } : null,
  }
}

const FUENTE_AMT = { nombre: 'AMT Quito · revisión técnica vehicular', url: 'https://web.amt.gob.ec/web/historialRtv/' }

/**
 * La revisión técnica de la AMT como «hallazgos» de AutoPublicador: el kilometraje se puede aplicar (solo llena el campo
 * si está vacío: lo que escribió el vendedor manda); lo demás es informativo. Los avisos son para el vendedor.
 */
export function investigacionAmt(amt?: AmtConsulta | null): Investigacion | null {
  if (!amt?.encontrada) return null
  const h: Hallazgo[] = []
  const avisos: string[] = []
  const k = kilometraje(amt)
  const rt = resumenRtv(amt)
  const v = amt.vehiculo
  if (k.ultima) {
    const etiqueta = `Kilometraje en la revisión técnica del ${fecha(k.ultima.fecha)}`
    // Si el odómetro bajó alguna vez, el dato no se ofrece para aplicar con un toque
    h.push(k.retrocesos.length ? { campo: null, etiqueta, valor: km(k.ultima.km), fuente: FUENTE_AMT }
      : { campo: 'kilometraje', etiqueta, valor: km(k.ultima.km), opciones: [String(k.ultima.km)], fuente: FUENTE_AMT })
  }
  if (rt?.ultima) h.push({ campo: null, etiqueta: 'Revisión técnica (Quito)', valor: `${rt.ultima.estado} el ${fecha(rt.ultima.fecha)}${rt.vigenteHasta ? ` · vigente hasta el ${fecha(rt.vigenteHasta)}` : ''}`, fuente: FUENTE_AMT })
  if (k.porAnio) h.push({ campo: null, etiqueta: 'Uso promedio', valor: `${km(k.porAnio)} por año`, fuente: FUENTE_AMT })
  if (v?.tipo || v?.subtipo) { const t = tipoAmt(v.tipo, v.subtipo); h.push({ campo: null, etiqueta: 'Tipo (AMT)', valor: `${t.clase}${t.motor ? ` · motor de ${t.motor}` : ''}`, fuente: FUENTE_AMT }) }
  if (rt && rt.presentadas) h.push({ campo: null, etiqueta: 'Revisiones técnicas en Quito', valor: `${rt.presentadas} presentada${rt.presentadas === 1 ? '' : 's'} desde ${rt.desde}${rt.noPresentadas ? ` · ${rt.noPresentadas} sin presentar` : ''}`, fuente: FUENTE_AMT })
  for (const x of k.retrocesos) avisos.push(`El kilometraje bajó de ${km(x.antes.km)} (${fecha(x.antes.fecha)}) a ${km(x.despues.km)} (${fecha(x.despues.fecha)}) según las revisiones técnicas: revisa el tablero antes de publicar.`)
  if (rt?.pendiente) avisos.push(`La AMT registra que no se presentó a la revisión técnica que vencía el ${fecha(rt.pendiente.vence)}.`)
  const hecha = (amt.revisiones ?? []).find((r) => r.fecha)
  const graves = (hecha?.defectos ?? []).filter((d) => /GRAVE|PELIGRO/i.test(d.resultado))
  if (hecha && graves.length && !/APROB/i.test(hecha.estado)) avisos.push(`La última revisión técnica quedó «${estadoRtv(hecha.estado)}» con defectos graves: ${graves.map((d) => d.elemento.toLowerCase()).join(', ')}.`)
  return { resumen: '', hallazgos: h, avisos, fuentes: [FUENTE_AMT] }
}

/** Une dos investigaciones (SRI + AMT) en una sola, como si fuera una consulta. */
export const unirInvestigaciones = (a: Investigacion, b: Investigacion | null): Investigacion =>
  b ? { ...a, hallazgos: [...a.hallazgos, ...b.hallazgos], avisos: [...a.avisos, ...b.avisos], fuentes: [...a.fuentes, ...b.fuentes] } : a

/**
 * Historial del odómetro según las revisiones técnicas de la AMT (más antiguo primero). Un «retroceso» es una lectura
 * menor que la anterior: posible cambio de tablero o adulteración del kilometraje.
 */
export function kilometraje(amt?: AmtConsulta) {
  const lecturas = (amt?.revisiones ?? []).filter((r) => r.fecha && r.kilometraje).map((r) => ({ fecha: r.fecha as string, km: r.kilometraje as number }))
    .sort((a, b) => a.fecha.localeCompare(b.fecha))
  const retrocesos = lecturas.slice(1).flatMap((l, i) => (l.km < lecturas[i].km ? [{ antes: lecturas[i], despues: l }] : []))
  const primera = lecturas[0], ultima = lecturas.at(-1)
  const anios = primera && ultima ? (Date.parse(ultima.fecha) - Date.parse(primera.fecha)) / (365.25 * 864e5) : 0
  const porAnio = anios >= 1 && ultima && primera && ultima.km > primera.km ? Math.round((ultima.km - primera.km) / anios) : null
  return { lecturas, retrocesos, ultima, porAnio }
}


const valor = (n?: number) => +(n ?? 0) || 0
const esTraspaso = (x: RubroSri) => /TRANSF/i.test(`${x.codigoTipoDeuda ?? ''} ${x.descripcionRubro ?? ''}`)

/** Valores pendientes en el SRI: matrícula (sin el traspaso), transferencia de dominio y recargos incluidos. */
/** Los valores pendientes no se pudieron consultar (el SRI falló en esa parte): no se dice «sin valores pendientes». */
export const deudasSinConfirmar = (sri?: { incompleto?: string[] } | null) => !!sri?.incompleto?.includes('rubros')

export function valoresPendientes(sri: SriConsulta) {
  const rubros = (sri.rubros ?? []).filter((x) => valor(x.valorRubro) > 0)
  const matricula = rubros.filter((x) => !esTraspaso(x)).reduce((s, x) => s + valor(x.valorRubro), 0)
  const traspaso = rubros.filter(esTraspaso).reduce((s, x) => s + valor(x.valorRubro), 0)
  const recargos = (sri.componentes ?? []).flatMap((c) => c.componentes ?? [])
    .filter((c) => /RECARGO|INTERES|MULTA/i.test(c.codigoComponente ?? '')).reduce((s, c) => s + valor(c.valorComponente), 0)
  return { rubros, matricula, traspaso, recargos, total: matricula + traspaso }
}

/** Hallazgos y avisos ya interpretados (cilindraje por impuesto ambiental, prohibición de enajenar, servicio…). */
export function interpretacion(r: RespuestaConsulta): Investigacion | null {
  const s = r.sri
  if (!s.encontrada || !s.base) return null
  return interpretarSri(r.placa, s.base, s.rubros ?? [], s.pagos ?? [], s.registrada ?? r.placa,
    { componentes: s.componentes, detallesPago: s.detallesPago, resumenPagos: s.resumenPagos, impuestoAmbiental: s.impuestoAmbiental, incompleto: s.incompleto })
}

export const fecha = (s?: string | null) => {
  const m = String(s ?? '').match(/^(\d{4})-(\d{2})-(\d{2})/)
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(s ?? '')
}

/**
 * Consultas oficiales que no se pueden leer automáticamente (captcha o servicio caído): se abren en su sitio con la
 * placa copiada. `amt` marca la que sobra cuando el servidor sí obtuvo el historial de la AMT.
 */
export const FUENTES_MANUALES = [
  { nombre: 'CTE · Citaciones', detalle: 'Infracciones de la Comisión de Tránsito del Ecuador. Pide un captcha.', url: 'https://servicios.axiscloud.ec/AutoServicio/inicio.jsp?ps_empresa=16&ps_accion=P55' },
  { nombre: 'ANT · Citaciones y puntos', detalle: 'Multas a nivel nacional. Su servicio estuvo caído (noviembre de 2026).', url: 'https://consultaweb.ant.gob.ec/PortalWEB/paginas/clientes/clp_criterio_consulta.jsp' },
  { nombre: 'AMT Quito · Valores a pagar', detalle: 'Infracciones de la Agencia Metropolitana de Tránsito.', url: 'https://www.amt.gob.ec/index.php/servicios/servicios-en-linea/' },
  { nombre: 'AMT Quito · Historial de revisión técnica', detalle: 'Fechas, resultados y kilometraje de la RTV en Quito.', url: 'https://web.amt.gob.ec/web/historialRtv/', amt: true },
  { nombre: 'SRI · Valores a pagar', detalle: 'La misma consulta del SRI, en su sitio oficial.', url: SRI_PAGINA },
]

/** Avisos del SRI más los de la revisión técnica (no se presentó a la última, defectos peligrosos o graves pendientes). */
export function avisosDe(r: RespuestaConsulta, inter = interpretacion(r)): string[] {
  const a = [...(inter?.avisos ?? [])]
  const revs = r.amt?.encontrada ? r.amt.revisiones ?? [] : []
  const rt = resumenRtv(r.amt)
  if (rt?.pendiente) a.push(`La AMT registra que el vehículo NO se presentó a la revisión técnica que vencía el ${fecha(rt.pendiente.vence)}.`)
  const ultimaHecha = revs.find((x) => x.fecha)
  const graves = (ultimaHecha?.defectos ?? []).filter((d) => /GRAVE|PELIGRO/i.test(d.resultado))
  if (ultimaHecha && graves.length && !/APROB/i.test(ultimaHecha.estado))
    a.push(`La última revisión técnica (${fecha(ultimaHecha.fecha)}) quedó «${estadoRtv(ultimaHecha.estado)}» con ${graves.length} defecto(s) grave(s): ${graves.map((d) => d.elemento.toLowerCase()).join(', ')}.`)
  return a
}

/** Informe en texto plano, para copiar o enviar por WhatsApp. */
export function informeTexto(r: RespuestaConsulta): string {
  const c = compararFuentes(r)
  const n = nivelDeVerificacion(r, c)
  const b = r.sri.base
  const l: string[] = [`INFORME DE PLACA ${r.placa}`, `Consultado: ${new Date(r.consultado).toLocaleString('es-EC')}`, `Verificación: ${textoNivel(r, n).titulo}`, '']
  for (const x of c) {
    const v = Object.entries(x.valores) as [Fuente, string][]
    l.push(`${x.dato}: ${v[0][1]}${x.estado === 'difiere' ? ` (${v.map(([f, y]) => `${NOMBRE_FUENTE[f]}: ${y}`).join(' · ')})` : ''}`)
  }
  const q = r.amt?.encontrada ? r.amt.vehiculo : null
  if (q?.tipo || q?.subtipo) { const t = tipoAmt(q.tipo, q.subtipo); l.push(`Tipo (AMT): ${t.clase}${t.motor ? ` · motor de ${t.motor}` : ''}`) }
  if (r.sri.encontrada && b) {
    const extra: [string, unknown][] = [['País de origen', b.descripcionPais], ['Clase', b.nombreClase], ['Servicio', b.descripcionServicio], ['Cantón', b.descripcionCanton], ['Último año pagado', b.ultimoAnioPagado]]
    for (const [k, v] of extra) if (v) l.push(`${k}: ${v}`)
  }
  const inter = interpretacion(r)
  const cc = inter?.hallazgos.find((h) => h.campo === 'motor')
  if (cc) l.push(`${cc.etiqueta}: ${cc.valor}`)
  if (r.sri.encontrada) {
    const v = valoresPendientes(r.sri)
    l.push('', deudasSinConfirmar(r.sri) ? 'Valores pendientes en el SRI: no se pudieron consultar (vuelve a consultar)'
      : v.total > 0 ? `Valores pendientes en el SRI: ${dinero(v.total)}` : 'Sin valores pendientes en el SRI')
    for (const x of v.rubros) l.push(`  · ${x.descripcionRubro} ${x.anioDesdePago && x.anioDesdePago !== x.anioHastaPago ? `${x.anioDesdePago}–` : ''}${x.anioHastaPago ?? ''}: ${dinero(valor(x.valorRubro))}`)
    const rp = r.sri.resumenPagos
    if (rp?.totalPagos) l.push(`Pagos registrados: ${rp.totalPagos} · Traspasos de dominio: ${rp.traspasos ?? 0}${rp.ultimoTraspaso ? ` (último ${fecha(rp.ultimoTraspaso)})` : ''}`)
  }
  const rev = r.atm.revisiones ?? []
  if (r.atm.encontrada) l.push(rev.length ? `Revisión técnica ATM: ${rev.length} registro(s), la última el ${fecha(rev[0].fecha)} (${rev[0].estado})` : 'Revisión técnica ATM: sin registros en Guayaquil')
  if (r.amt?.encontrada) {
    const revs = (r.amt.revisiones ?? []).filter((x) => x.fecha)
    const k = kilometraje(r.amt)
    const rt = resumenRtv(r.amt)
    l.push(revs.length ? `Revisión técnica AMT Quito: ${revs.length} presentada(s) desde ${rt?.desde}, la última el ${fecha(revs[0].fecha)} (${estadoRtv(revs[0].estado)})` : 'Revisión técnica AMT Quito: sin revisiones presentadas')
    if (rt?.vigenteHasta) l.push(`Revisión técnica vigente hasta el ${fecha(rt.vigenteHasta)}`)
    else if (rt?.pendiente) l.push(`Revisión técnica pendiente: no se presentó a la que vencía el ${fecha(rt.pendiente.vence)}`)
    else if (rt?.porPresentar) l.push(`Revisión técnica por presentar: el plazo de este período va hasta el ${fecha(rt.porPresentar.vence)}`)
    if (k.ultima) l.push(`Kilometraje registrado: ${km(k.ultima.km)} (${fecha(k.ultima.fecha)})${k.porAnio ? ` · promedio ${km(k.porAnio)} por año` : ''}`)
    for (const x of k.retrocesos) l.push(`⚠ El kilometraje bajó de ${km(x.antes.km)} (${fecha(x.antes.fecha)}) a ${km(x.despues.km)} (${fecha(x.despues.fecha)})`)
  }
  for (const a of avisosDe(r, inter)) l.push(`⚠ ${a}`)
  l.push('', `Fuentes: ${['SRI (srienlinea.sri.gob.ec)', 'ATM Guayaquil (consultas.atm.gob.ec)', r.amt?.encontrada ? 'AMT Quito (web.amt.gob.ec)' : ''].filter(Boolean).join(', ')}.`)
  return l.join('\n')
}
