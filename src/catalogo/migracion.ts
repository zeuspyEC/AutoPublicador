// Pasar lo que está guardado SOLO en este teléfono (navegador o app instalada: cada uno guarda aparte) al servidor del
// negocio, sin perder ni duplicar nada:
//  · Cada vehículo se COMPLETA en el servidor (lo vacío se llena; si un dato distinto ya existe, se conserva el del
//    servidor y se informa como conflicto). Nunca se sobrescribe ni se borra nada.
//  · Cada foto se compara por contenido (sha256) y a la vista (huella): si ya está, no se sube otra vez. Se sube tal
//    cual está guardada (sin volver a comprimirla) y el servidor comprueba que llegó completa.
//  · Placas escritas de otra forma (ABC123 / ABC0123) no se unen solas: quedan en «revisar».
//  · Repetirlo no crea duplicados (idempotente) y se puede retomar si se corta. Lo local NO se borra.
import { idDispositivo, type ConfigServidor } from '../servicios/servidorPropio'
import { distanciaHuellas, huellaImagen, placaCanonica, sha256Hex, UMBRAL_PARECIDA } from './huellas'
import type { Unidad } from './inventario'
import { imagenesLocales, leerUnidadesLocales } from './repositorio'

export interface FotoServidor { id: string; placa: string; orden: number; url: string; sha256?: string | null; huella?: string | null; estado?: string }
export interface Conflicto { placa: string; campo: string; servidor: unknown; recibido: unknown }
export interface InformeMigracion {
  fecha: string
  terminado: boolean
  vehiculos: { detectados: number; nuevos: string[]; yaEstaban: string[]; completados: { placa: string; campos: string[] }[]; conflictos: Conflicto[]; revisar: { placa: string; parecidaA: string }[]
    /** Se quitaron en el servidor (están en «Quitados»): el pase no los resucita. */
    quitados?: string[] }
  fotos: { detectadas: number; subidas: number; verificadas: number; yaEstaban: number; parecidas: number; fallidas: number }
  errores: string[]
}

const CLAVE_INFORME = 'ap.migracion.ultima'

export function ultimoInforme(): InformeMigracion | null {
  try { return JSON.parse(localStorage.getItem(CLAVE_INFORME) ?? 'null') as InformeMigracion | null } catch { return null }
}

function cliente(c: ConfigServidor) {
  const base = c.url.replace(/\/+$/, '')
  async function pedir<T>(ruta: string, init: RequestInit = {}): Promise<T> {
    const r = await fetch(base + ruta, { ...init, headers: { 'X-Clave': c.clave, 'X-Dispositivo': idDispositivo(), ...(init.headers as Record<string, string>) } })
    const j = await r.json().catch(() => null)
    if (!r.ok) throw Object.assign(new Error(j?.error ?? `El servidor respondió ${r.status}`), { datos: j })
    return j as T
  }
  return { base, pedir }
}

/** Huellas visuales de fotos del servidor que aún no la tienen (anteriores a v0.22): se calculan aquí con el mismo método
 *  y el servidor solo las guarda si faltaban. Devuelve cuántas se completaron. */
export async function completarHuellas(c: ConfigServidor, fotos: FotoServidor[], avance?: (t: string) => void): Promise<number> {
  const { base, pedir } = cliente(c)
  const faltan = fotos.filter((f) => !f.huella)
  let hechas = 0
  for (const [i, f] of faltan.entries()) {
    avance?.(`Comparando fotos ${i + 1} de ${faltan.length}…`)
    try {
      const blob = await (await fetch(base + f.url)).blob()
      const huella = await huellaImagen(blob)
      if (!huella) continue
      await pedir(`/fotos/${f.placa}/${f.id}/huella`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ huella }) })
      f.huella = huella
      hechas++
    } catch { /* se intenta la próxima vez */ }
  }
  return hechas
}

export async function migrarAlServidor(c: ConfigServidor, avance?: (texto: string) => void): Promise<InformeMigracion> {
  const { pedir } = cliente(c)
  const inf: InformeMigracion = {
    fecha: new Date().toISOString(), terminado: false,
    vehiculos: { detectados: 0, nuevos: [], yaEstaban: [], completados: [], conflictos: [], revisar: [] },
    fotos: { detectadas: 0, subidas: 0, verificadas: 0, yaEstaban: 0, parecidas: 0, fallidas: 0 },
    errores: [],
  }
  const guardarInforme = () => { try { localStorage.setItem(CLAVE_INFORME, JSON.stringify(inf)) } catch { /* sin espacio */ } }
  avance?.('Revisando lo que ya tiene el servidor…')
  const servidor = await pedir<{ unidades: Unidad[]; fotos: Record<string, FotoServidor[]> }>('/catalogo')
  const placasServidor = new Set(servidor.unidades.map((u) => u.placa))
  const canonicas = new Map(servidor.unidades.map((u) => [placaCanonica(u.placa), u.placa]))
  const locales = leerUnidadesLocales()
  inf.vehiculos.detectados = locales.length

  for (const [i, u] of locales.entries()) {
    avance?.(`Pasando ${i + 1} de ${locales.length} (${u.placa})…`)
    try {
      const otra = placasServidor.has(u.placa) ? undefined : canonicas.get(placaCanonica(u.placa))
      const r = await pedir<{ creada: boolean; completados: string[]; conflictos: { campo: string; servidor: unknown; recibido: unknown }[] }>(
        `/catalogo/${u.placa}?modo=completar`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(u) })
      if (r.creada) inf.vehiculos.nuevos.push(u.placa)
      else {
        inf.vehiculos.yaEstaban.push(u.placa)
        if (r.completados.length) inf.vehiculos.completados.push({ placa: u.placa, campos: r.completados })
      }
      inf.vehiculos.conflictos.push(...r.conflictos.map((x) => ({ placa: u.placa, ...x })))
      if (otra) inf.vehiculos.revisar.push({ placa: u.placa, parecidaA: otra })

      const imgs = await imagenesLocales(u.placa)
      inf.fotos.detectadas += imgs.length
      if (!imgs.length) continue
      let enServidor = servidor.fotos[u.placa] ?? []
      // Las fotos del servidor anteriores a v0.22 no tienen huella visual: se completa antes de comparar
      if (enServidor.some((f) => !f.huella)) await completarHuellas(c, enServidor, avance)
      for (const img of imgs) {
        const [sha, huella] = await Promise.all([sha256Hex(img.blob), huellaImagen(img.blob)])
        if (sha && enServidor.some((f) => f.sha256 === sha)) { inf.fotos.yaEstaban++; continue }
        if (huella && enServidor.some((f) => f.huella && distanciaHuellas(f.huella, huella) <= UMBRAL_PARECIDA)) { inf.fotos.parecidas++; continue }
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
