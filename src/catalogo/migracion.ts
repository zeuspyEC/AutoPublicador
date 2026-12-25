// Pasar lo que está guardado SOLO en este teléfono (navegador o app instalada: cada uno guarda aparte) al servidor del
// negocio, sin perder ni duplicar nada:
//  · Cada vehículo se COMPLETA en el servidor (lo vacío se llena; si un dato distinto ya existe, se conserva el del
//    servidor y se informa como conflicto). Nunca se sobrescribe ni se borra nada.
//  · Cada foto se compara por contenido (sha256) y a la vista (huella): si ya está, no se sube otra vez. Se sube tal
//    cual está guardada (sin volver a comprimirla) y el servidor comprueba que llegó completa.
//  · Placas escritas de otra forma (ABC123 / ABC0123) no se unen solas: quedan en «revisar».
//  · Repetirlo no crea duplicados (idempotente) y se puede retomar si se corta. Lo local NO se borra.
import { pedirJson, type ConfigServidor } from '../servicios/servidorPropio'
import { guardarJson, leerJson } from '../servicios/almacen'
import { distanciaHuellas, huellaImagen, sha256Hex, UMBRAL_PARECIDA } from './huellas'
import { placaCanonica } from '../servicios/placa'
import { CAMPOS_ATENCION, seDiceVendido, type Unidad } from './inventario'
import { imagenesLocales, leerUnidadesLocales } from './repositorio'

export interface FotoServidor { id: string; placa: string; orden: number; url: string; sha256?: string | null; huella?: string | null; estado?: string }
export interface Conflicto { placa: string; campo: string; servidor: unknown; recibido: unknown }
export interface InformeMigracion {
  fecha: string
  terminado: boolean
  /** Solo se comparó con el servidor, sin enviar nada (lo que se muestra al abrir el catálogo): `faltan` dice qué falta. */
  soloRevision?: boolean
  vehiculos: { detectados: number; nuevos: string[]; yaEstaban: string[]; completados: { placa: string; campos: string[] }[]; conflictos: Conflicto[]; revisar: { placa: string; parecidaA: string }[]
    /** Se quitaron en el servidor (están en «Quitados»): el pase no los resucita. */
    quitados?: string[]
    /** Revisión: vehículos de este teléfono que el servidor NO tiene. */
    faltan?: string[] }
  fotos: { detectadas: number; subidas: number; verificadas: number; yaEstaban: number; parecidas: number; fallidas: number
    /** Revisión: fotos de este teléfono que el servidor no tiene (ni igual ni casi igual). */
    faltan?: number }
  errores: string[]
}

/** ¿Falta pasar algo? Un pase o una revisión terminados sin errores, sin nada que falte y sin datos por completar. */
export function todoEnServidor(i: InformeMigracion | null): boolean {
  return !!i?.terminado && !i.errores.length && !i.fotos.fallidas && !(i.vehiculos.faltan?.length) && !i.fotos.faltan && !(i.soloRevision && i.vehiculos.completados.length)
}

const CLAVE_INFORME = 'ap.migracion.ultima'

export function ultimoInforme(): InformeMigracion | null {
  const i = leerJson<InformeMigracion | null>(CLAVE_INFORME, null)
  return i?.vehiculos && i.fotos && Array.isArray(i.vehiculos.completados) && Array.isArray(i.errores) ? i : null
}

function cliente(c: ConfigServidor) {
  const base = c.url.replace(/\/+$/, '')
  const pedir = <T,>(ruta: string, init: RequestInit = {}) => pedirJson<T>(c, ruta, init)
  return { base, pedir }
}

/** Huellas visuales de fotos del servidor que aún no la tienen (anteriores a v0.22): se calculan aquí con el mismo método
 *  y el servidor solo las guarda si faltaban. Devuelve cuántas se completaron. */
export async function completarHuellas(c: ConfigServidor, fotos: FotoServidor[], avance?: (t: string) => void, guardar = true): Promise<number> {
  const { base, pedir } = cliente(c)
  const faltan = fotos.filter((f) => !f.huella)
  let hechas = 0
  for (const [i, f] of faltan.entries()) {
    avance?.(`Comparando fotos ${i + 1} de ${faltan.length}…`)
    try {
      const blob = await (await fetch(base + f.url)).blob()
      const huella = await huellaImagen(blob)
      if (!huella) continue
      if (guardar) await pedir(`/fotos/${f.placa}/${f.id}/huella`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ huella }) })
      f.huella = huella
      hechas++
    } catch { /* se intenta la próxima vez */ }
  }
  return hechas
}

// Lo vacío para el servidor (misma regla que `vacio` de servidor-local/servidor.py)
const vacio = (v: unknown) => v === null || v === undefined || v === '' || (Array.isArray(v) && !v.length) || (typeof v === 'object' && !Array.isArray(v) && !Object.keys(v as object).length)

// Datos del vehículo que un pase puede completar. Nada más cuenta como «falta» (RC-31): ni campos de versiones viejas que el
// servidor no guarda («foto», de la 0.17), ni los avisos que él pone y quita (AVISOS_TEMPORALES en servidor-local/servidor.py)
const SE_COMPLETA: readonly (keyof Unidad)[] = ['precio', 'consulta', 'amt', 'version', 'kilometraje', 'color', 'transmision', 'combustible',
  'destacados', 'deudas', 'negociable', 'estado', 'decirVendido', 'precioAnterior', 'manual', ...CAMPOS_ATENCION]

/**
 * Pasa al servidor lo de este teléfono. Con `soloRevisar` NO envía nada: compara igual (placa exacta o escrita de otra forma;
 * fotos por contenido y a la vista) y dice qué falta. Así, al abrir el catálogo, se sabe de verdad si los vehículos que
 * siguen guardados en el teléfono ya están en el servidor, en vez de mostrarlos siempre como «solo en este teléfono».
 */
export async function migrarAlServidor(c: ConfigServidor, avance?: (texto: string) => void, { soloRevisar = false } = {}): Promise<InformeMigracion> {
  const { pedir } = cliente(c)
  const inf: InformeMigracion = {
    fecha: new Date().toISOString(), terminado: false, ...(soloRevisar ? { soloRevision: true } : {}),
    vehiculos: { detectados: 0, nuevos: [], yaEstaban: [], completados: [], conflictos: [], revisar: [], ...(soloRevisar ? { faltan: [] } : {}) },
    fotos: { detectadas: 0, subidas: 0, verificadas: 0, yaEstaban: 0, parecidas: 0, fallidas: 0, ...(soloRevisar ? { faltan: 0 } : {}) },
    errores: [],
  }
  const guardarInforme = () => guardarJson(CLAVE_INFORME, inf)
  avance?.('Revisando lo que ya tiene el servidor…')
  const servidor = await pedir<{ unidades: Unidad[]; fotos: Record<string, FotoServidor[]> }>('/catalogo')
  const placasServidor = new Set(servidor.unidades.map((u) => u.placa))
  const canonicas = new Map(servidor.unidades.map((u) => [placaCanonica(u.placa), u.placa]))
  const locales = leerUnidadesLocales()
  inf.vehiculos.detectados = locales.length

  for (const [i, u] of locales.entries()) {
    avance?.(soloRevisar ? `Comparando con el servidor ${i + 1} de ${locales.length}…` : `Pasando ${i + 1} de ${locales.length} (${u.placa})…`)
    try {
      const otra = placasServidor.has(u.placa) ? undefined : canonicas.get(placaCanonica(u.placa))
      if (soloRevisar) {
        const actual = servidor.unidades.find((x) => x.placa === u.placa)
        if (actual) {
          inf.vehiculos.yaEstaban.push(u.placa)
          // Lo que el pase completaría: datos que aquí tienen valor y en el servidor están vacíos
          // (sin marcar «se puede decir que se vendió» no falta nada: un servidor anterior al contrato 12 no trae ese dato)
          const campos = SE_COMPLETA.filter((k) => !vacio(u[k]) && vacio(actual[k]) && (k !== 'decirVendido' || seDiceVendido(u)))
          if (campos.length) inf.vehiculos.completados.push({ placa: u.placa, campos })
        } else if (otra) inf.vehiculos.revisar.push({ placa: u.placa, parecidaA: otra })
        else {
          // ¿Se quitó a propósito en el servidor? (lo último anotado de esa placa es una baja): no falta, no se resucita
          const historial = await pedir<{ tipo: string }[]>(`/cambios?placa=${encodeURIComponent(u.placa)}&limite=200`)
          const ultimo = historial.find((h) => h.tipo === 'alta' || h.tipo === 'baja' || h.tipo === 'devuelto')
          if (ultimo?.tipo === 'baja') (inf.vehiculos.quitados ??= []).push(u.placa)
          else inf.vehiculos.faltan!.push(u.placa)
          const imgs = await imagenesLocales(u.placa)
          inf.fotos.detectadas += imgs.length
          if (ultimo?.tipo !== 'baja') inf.fotos.faltan! += imgs.length
          continue
        }
      } else {
        const r = await pedir<{ unidad?: Partial<Unidad>; creada: boolean; completados: string[]; conflictos: { campo: string; servidor: unknown; recibido: unknown }[] }>(
          `/catalogo/${u.placa}?modo=completar`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(u) })
        if (r.creada) inf.vehiculos.nuevos.push(u.placa)
        else {
          inf.vehiculos.yaEstaban.push(u.placa)
          if (r.completados.length) inf.vehiculos.completados.push({ placa: u.placa, campos: r.completados })
        }
        inf.vehiculos.conflictos.push(...r.conflictos.map((x) => ({ placa: u.placa, ...x })))
        if (otra) inf.vehiculos.revisar.push({ placa: u.placa, parecidaA: otra })
        // Un servidor anterior al contrato 12 descarta la marca: se dice, para que no parezca pasada
        if (seDiceVendido(u) && r.unidad?.decirVendido === undefined) inf.errores.push(`${u.placa}: no se guardó «Se les puede decir a los clientes que se vendió»: hay que actualizar el servidor del negocio.`)
      }

      const imgs = await imagenesLocales(u.placa)
      inf.fotos.detectadas += imgs.length
      if (!imgs.length) continue
      // En la revisión, una placa escrita de otra forma se compara con las fotos de esa otra
      let enServidor = servidor.fotos[soloRevisar && otra ? otra : u.placa] ?? []
      // Las fotos del servidor anteriores a v0.22 no tienen huella visual: se calcula antes de comparar (la revisión no la guarda)
      if (enServidor.some((f) => !f.huella)) await completarHuellas(c, enServidor, avance, !soloRevisar)
      for (const img of imgs) {
        const [sha, huella] = await Promise.all([sha256Hex(img.blob), huellaImagen(img.blob)])
        if (sha && enServidor.some((f) => f.sha256 === sha)) { inf.fotos.yaEstaban++; continue }
        if (huella && enServidor.some((f) => f.huella && distanciaHuellas(f.huella, huella) <= UMBRAL_PARECIDA)) { inf.fotos.parecidas++; continue }
        if (soloRevisar) { inf.fotos.faltan!++; continue }
        try {
          const f = await pedir<FotoServidor>(`/fotos/${u.placa}`, {
            method: 'POST', body: img.blob,
            headers: { 'Content-Type': img.blob.type || 'image/jpeg', 'X-Omitir-Parecidas': '1', ...(sha ? { 'X-Sha256': sha } : {}), ...(huella ? { 'X-Huella': huella } : {}) },
          })
          if (f.estado === 'nueva') {
            inf.fotos.subidas++
            if (sha && f.sha256 === sha) inf.fotos.verificadas++ // el servidor recibió exactamente lo que se mandó
            enServidor = [...enServidor, f]
          } else if (f.estado === 'duplicada') inf.fotos.yaEstaban++
          else inf.fotos.parecidas++
        } catch (e) {
          inf.fotos.fallidas++
          inf.errores.push(`${u.placa}: ${(e as Error).message}`)
        }
      }
    } catch (e) {
      if ((e as { datos?: { quitado?: boolean } }).datos?.quitado) (inf.vehiculos.quitados ??= []).push(u.placa)
      else inf.errores.push(`${u.placa}: ${(e as Error).message}`)
    }
    guardarInforme() // si se corta, lo hecho queda anotado; repetirlo continúa sin duplicar
  }
  inf.terminado = true
  guardarInforme()
  return inf
}
