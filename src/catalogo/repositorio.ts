// Dónde viven el catálogo y sus fotos. La página usa SIEMPRE esta interfaz, así que funciona igual:
//  · «local»: en este teléfono (localStorage + IndexedDB), con las pestañas sincronizadas al instante (BroadcastChannel)
//  · «servidor»: en el servidor propio (REST + WebSocket), con todos los teléfonos sincronizados al instante. Sin señal se
//    sigue trabajando: cada cambio entra primero a una COLA guardada en el teléfono (sobrevive a cerrar la app y a reiniciar)
//    y se envía al volver la conexión, con su identificador (un reintento no repite nada) y la versión del vehículo sobre
//    la que se hizo: si otro teléfono cambió lo mismo, hay conflicto para elegir; si cambió otra cosa, se combinan solos.
//    Una COPIA de lectura del catálogo permite consultarlo sin señal.
// Migrar = cambiar la dirección del servidor; la app no cambia.
import contrato from '../contrato.json'
import { guardarJson, leerJson } from '../servicios/almacen'
import { cabecerasServidor, configServidor, mismaPuertaConOtroNombre, type ConfigServidor } from '../servicios/servidorPropio'
import { huellaImagen, sha256Hex } from './huellas'
import { soltarFoto, urlDeFoto, type Encuadre } from './objetos'
import { CAMPOS_ATENCION, esObjeto, normalizarUnidad, seDiceVendido, type Unidad } from './inventario'
import type { ServidorDibuja } from './fotosConPrecio'

/** Dónde está cada foto: solo en el teléfono, en la cola, subiendo, o recibida y verificada (sha256) por el servidor. */
export type EstadoFoto = 'local' | 'pendiente' | 'subiendo' | 'verificada'
/** `ancho`/`alto`: medidas de la foto original (las da el servidor). `encuadre`: dónde está el vehículo (objetos.ts). */
export interface Foto { id: string; placa: string; orden: number; url: string; sha256?: string | null; huella?: string | null; estado?: EstadoFoto; ancho?: number; alto?: number; encuadre?: Encuadre | null; procesada?: FotoProcesada | null }
/** Versión para Marketplace que prepara el servidor (v0.35: encuadre, personas fuera, tamaño). null/ausente: el servidor no la hace. */
export type FotoProcesada =
  | { estado: 'pendiente'; actualizando?: boolean; progreso?: ProgresoFoto }
  | { estado: 'error'; error: string }
  | { estado: 'lista'; url: string; ancho?: number; alto?: number; recortada: boolean; personasQuitadas: number; personasFuera: number; personasVisibles: number; revisar?: MotivoRevisar[] }
/** La operación que el servidor está haciendo AHORA con la foto (la avisa al empezarla: no es una estimación). */
export interface ProgresoFoto { etapa: string; texto: string; pasada?: number }
/** Por qué hay que mirar la foto: una entrada por persona que no se borró. caja: dónde está, en fracciones de la foto final. */
export interface MotivoRevisar { motivo: string; texto: string; caja?: [number, number, number, number] | null }
/** Cómo va DE VERDAD la preparación de fotos (v0.38). Que el servidor responda no dice nada de esto. */
export interface Procesamiento {
  estado: 'activo' | 'pausado' | 'pendiente' | 'recuperando' | 'fallido' | 'alDia' | 'apagado'
  texto: string; causa?: string | null; pendientes?: number; errores?: number; ultimaLista?: string | null
}
const TITULOS: Record<Procesamiento['estado'], string> = { activo: 'Mejorando fotos', pausado: 'Fotos en pausa', pendiente: 'Fotos en espera',
  recuperando: 'Recuperándose', fallido: 'Fotos detenidas', alDia: 'Fotos al día', apagado: 'Fotos sin preparar' }
/** Si las fotos NO avanzan ahora mismo: título corto y por qué. null = avanzan. Sin conexión no se sabe, y se dice así.
 *  «undefined»: el servidor es anterior a la v0.38 y no lo informa. */
export function fotosDetenidas(p: Procesamiento | null | undefined): { titulo: string; texto: string; grave: boolean } | null {
  if (p === null) return { titulo: 'Sin conexión', texto: 'Sin conexión con el servidor: se verá cómo van las fotos al reconectar', grave: false }
  if (!p || p.estado === 'activo' || p.estado === 'alDia') return null
  return { titulo: TITULOS[p.estado], texto: p.texto, grave: p.estado === 'fallido' }
}
/** Estado de la automatización (GET /catalogo/automatizacion). */
export interface Automatizacion {
  cadena: { activa: boolean; firma: string | null; pasos: { nombre: string; descripcion?: string; version: number; aviso?: string | null }[] }
  fotos: { listas: number; pendientes: number; errores: number; personasVisibles: number; personasQuitadas: number }
  procesamiento?: Procesamiento
  /** Resultados guardados para no repetir trabajo, y cuánto tarda una foto la primera vez y cuando ya estaba hecha (v0.38). */
  cache?: { fotos: number; bytesFotos: number; operaciones: number; bytesOperaciones: number
    primeraVez: { fotos: number; msMediana: number | null }; reutilizadas: { fotos: number; msMediana: number | null } } | null
  entrada: { activa: boolean; ultimaRevision: string | null; ultimoError: string | null; cuentas: Record<string, number>
    problemas: { ruta: string; placa: string | null; estado: string; motivo: string; detalle: string | null; momento: string }[]
    ultimaRecibida: { momento: string; placa: string } | null }
  /** El catálogo, las fichas y las fotos con precio los rehace solo el servidor (v0.53). Ausente: los arma la app abierta. */
  servidor?: ServidorDibuja
}
/** Carpetas compartidas detenidas porque no se sabe de qué vehículo son, con el motivo. Las que se están leyendo o ya se
 * decidieron no salen: se resuelven solas en segundos. El servidor manda lo más nuevo primero, y eso es lo que vale. */
export function carpetasEnEspera(entrada: Automatizacion['entrada'] | undefined): { carpeta: string; motivo: string }[] {
  const vistas = new Map<string, string>()
  for (const p of entrada?.problemas ?? []) {
    if ((p.estado !== 'buscando' && p.estado !== 'sin-placa') || !p.ruta.includes('/')) continue
    const carpeta = p.ruta.split('/')[0]
    if (!vistas.has(carpeta)) vistas.set(carpeta, (p.detalle || p.motivo).replace(/^Carpeta «.*?»: /, ''))
  }
  return [...vistas].filter(([, m]) => !/^(leyendo las fotos|placa [A-Z0-9]+ \()/.test(m)).map(([carpeta, motivo]) => ({ carpeta, motivo }))
}
/** El ZIP con las fotos listas para Marketplace de un vehículo (las pendientes no van). */
export interface ZipMarketplace { blob: Blob; nombre: string; listas: number; pendientes: number }
/** Dos teléfonos cambiaron el mismo dato: se elige campo por campo (nunca gana solo el último). */
export interface Conflicto { id: string; placa: string; mia: Unidad; servidor: Unidad | null; campos: string[]; mensaje: string; propuesta: Unidad | null }
/** Un cambio que el servidor no aceptó: NO se borra (la foto y los datos siguen en el teléfono) hasta que la persona decide. */
export interface NoAceptado { id: string; placa: string; tipo: string; motivo: string }
/** `servidorAnterior`: el servidor del negocio es de una versión anterior a esta app; lo pendiente espera a que se actualice. */
export interface EstadoCola { pendientes: number; placas: string[]; conflictos: Conflicto[]; rechazos: string[]; noAceptados: NoAceptado[]; servidorAnterior: boolean }
/** Lo quitado del catálogo en los últimos 30 días (en el servidor): se puede devolver con sus fotos. */
export interface Quitado { placa: string; quitado: string; unidad: Unidad; fotos: number }
export type Evento =
  | { tipo: 'unidad'; unidad: Unidad }
  | { tipo: 'borrada'; placa: string }
  | { tipo: 'fotos'; placa: string; fotos: Foto[] }
  | { tipo: 'progreso'; placa: string; id: string; progreso: ProgresoFoto } // qué está haciendo el servidor con una foto
  | { tipo: 'procesamiento'; procesamiento: Procesamiento | null | undefined } // cómo va la preparación de fotos (null: sin conexión, no se sabe)
  | { tipo: 'todo' } // hay que recargar todo (p. ej., al reconectar)
  | ({ tipo: 'cola' } & EstadoCola) // cambios por enviar, conflictos y rechazos del servidor
  | { tipo: 'aviso'; texto: string } // algo que la persona debe saber (p. ej., el servidor del negocio quedó desactualizado)
export type EstadoConexion = 'local' | 'conectado' | 'conectando' | 'sin-conexion' | 'clave-incorrecta'
export interface Datos { unidades: Unidad[]; fotos: Record<string, Foto[]> }

export interface Repositorio {
  tipo: 'local' | 'servidor'
  cargar(): Promise<Datos>
  /** Solo con servidor: la copia de este teléfono, sin esperar a la red (null = todavía no hay). */
  copia?(): Promise<Datos | null>
  guardar(u: Unidad): Promise<void>
  borrar(placa: string): Promise<void>
  /** Una foto que no se puede leer no detiene a las demás: se avisa con `alIlegible` y se sigue (RC-32). */
  subirFotos(placa: string, archivos: Blob[], alIlegible?: (archivo: Blob) => void): Promise<Foto[]>
  borrarFoto(placa: string, id: string): Promise<Foto[]>
  ordenarFotos(placa: string, ids: string[]): Promise<Foto[]>
  escuchar(alCambiar: (e: Evento) => void, alEstado: (e: EstadoConexion) => void): () => void
  /** Conflicto resuelto: «elegida» es lo que queda (null = quedarse con lo del servidor y descartar lo de este teléfono). */
  resolverConflicto?(id: string, elegida: Unidad | null): Promise<void>
  /** Un cambio no aceptado: volver a intentarlo o descartarlo (recién ahí se borra del teléfono). */
  reintentar?(id: string): Promise<void>
  descartar?(id: string): Promise<void>
  papelera?(): Promise<Quitado[]>
  devolver?(placa: string, quitado: string): Promise<void>
  /** Solo con servidor: ZIP de las fotos listas para Marketplace y estado de la automatización. */
  zipMarketplace?(placa: string): Promise<ZipMarketplace>
  automatizacion?(): Promise<Automatizacion>
}

export const MAX_FOTOS = contrato.limites.fotosPorVehiculo

/** Cuántas fotos del vehículo están listas para Marketplace (null: el servidor no las prepara o son fotos locales). */
export function resumenMarketplace(fotos: Foto[]) {
  const con = fotos.filter((f) => f.procesada)
  if (!con.length) return null
  const cuenta = (e: string) => con.filter((f) => f.procesada!.estado === e).length
  const visibles = con.reduce((n, f) => n + (f.procesada!.estado === 'lista' ? f.procesada!.personasVisibles : 0), 0)
  const porRevisar = con.filter((f) => f.procesada!.estado === 'lista' && f.procesada!.personasVisibles > 0).length
  return { listas: cuenta('lista'), pendientes: cuenta('pendiente') + (fotos.length - con.length), errores: cuenta('error'), visibles, porRevisar }
}

/** Anota en la lista la etapa que el servidor empezó con una foto. Un aviso atrasado no pisa una foto que ya está lista. */
export function conProgreso(fotos: Foto[], id: string, progreso: ProgresoFoto): Foto[] {
  return fotos.some((f) => f.id === id && f.procesada?.estado === 'pendiente')
    ? fotos.map((f) => (f.id === id && f.procesada?.estado === 'pendiente' ? { ...f, procesada: { ...f.procesada, progreso } } : f)) : fotos
}

/** Reduce la foto (lado mayor 1600 px, JPEG): el PDF pesa poco y se ve nítido. */
export async function prepararFoto(archivo: Blob): Promise<Blob> {
  const img = await createImageBitmap(archivo)
  const escala = Math.min(1, 1600 / Math.max(img.width, img.height))
  const c = document.createElement('canvas')
  c.width = Math.round(img.width * escala); c.height = Math.round(img.height * escala)
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
  img.close()
  return new Promise((ok, mal) => c.toBlob((b) => (b ? ok(b) : mal(new Error('No se pudo leer la foto'))), 'image/jpeg', 0.85))
}

/** La foto lista para guardar o, si el teléfono no puede leerla (dañada, sin descargar, formato raro), null y el aviso. */
async function prepararSiSeLee(archivo: Blob, alIlegible?: (archivo: Blob) => void): Promise<Blob | null> {
  try { return await prepararFoto(archivo) } catch { alIlegible?.(archivo); return null }
}

// ───────────────────────── En este teléfono ─────────────────────────

const CLAVE_UNIDADES = 'ap.catalogo'
// Base del teléfono: nombre, versión y almacenes salen del contrato único (las pruebas siembran con los mismos datos)
const BD = contrato.baseDeDatosTelefono
const BASE = BD.nombre, VIEJO = 'fotos', IMAGENES = 'imagenes', COLA = 'cola', ESPEJO = 'espejo'
interface Imagen { id: string; placa: string; orden: number; blob: Blob }

const soloUnidades = (l: Unidad[]) => l.filter((u) => typeof u?.placa === 'string')
/** Un catálogo utilizable (del servidor o de la copia), o null si no lo es: lo que no se entiende nunca reemplaza a la copia buena. */
function catalogoValido<T extends { unidades: Unidad[]; fotos: Record<string, Foto[]> }>(d: T | null | undefined): T | null {
  if (!d || !Array.isArray(d.unidades) || !esObjeto(d.fotos)) return null
  const fotos = Object.fromEntries(Object.entries(d.fotos).map(([p, l]) => [p, Array.isArray(l) ? l.filter((f) => typeof f?.url === 'string') : []]))
  return { ...d, unidades: soloUnidades(d.unidades), fotos }
}

export const leerUnidadesLocales = (): Unidad[] => {
  return soloUnidades(leerJson<Unidad[]>(CLAVE_UNIDADES, [])).map(normalizarUnidad)
}
const escribirUnidades = (l: Unidad[]) => guardarJson(CLAVE_UNIDADES, l)

function abrirBase(): Promise<IDBDatabase> {
  return new Promise((ok, mal) => {
    const r = indexedDB.open(BASE, BD.version)
    r.onupgradeneeded = (e) => {
      const db = r.result
      // Los almacenes que falten (v3 sumó la cola sin conexión y la copia de lectura); nunca toca los que ya tienen datos
      for (const [nombre, a] of Object.entries(BD.almacenes) as [string, { clave: string; indices?: string[] }][]) {
        if (db.objectStoreNames.contains(nombre)) continue
        const s = db.createObjectStore(nombre, { keyPath: a.clave })
        for (const i of a.indices ?? []) s.createIndex(i, i)
      }
      // v1 guardaba UNA foto por placa (clave = placa): se pasa al formato nuevo como foto principal
      if (e.oldVersion === 1 && db.objectStoreNames.contains(VIEJO)) {
        const t = r.transaction!
        const viejo = t.objectStore(VIEJO), nuevo = t.objectStore(IMAGENES)
        viejo.openCursor().onsuccess = (ev) => {
          const c = (ev.target as IDBRequest<IDBCursorWithValue | null>).result
          if (!c) { db.deleteObjectStore(VIEJO); return }
          nuevo.put({ id: `v1-${c.key}`, placa: String(c.key), orden: 0, blob: c.value } satisfies Imagen)
          c.continue()
        }
      }
    }
    r.onsuccess = () => ok(r.result)
    r.onerror = () => mal(r.error)
  })
}

async function enAlmacen<T>(almacen: string, modo: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest | void): Promise<T> {
  const db = await abrirBase()
  return new Promise((ok, mal) => {
    const t = db.transaction(almacen, modo)
    const r = f(t.objectStore(almacen))
    t.oncomplete = () => { ok((r ? r.result : undefined) as T); db.close() }
    // «abort» también: sin espacio al confirmar no hay «error», y quien guardaba esperaba para siempre sin avisar (RC-19)
    t.onerror = t.onabort = () => { mal(t.error ?? new Error('El teléfono no pudo guardar el cambio')); db.close() }
  })
}
const enBase = <T,>(modo: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest | void) => enAlmacen<T>(IMAGENES, modo, f)

const aFoto = (i: Imagen): Foto => {
  return { id: i.id, placa: i.placa, orden: i.orden, url: urlDeFoto(i.id, i.blob), estado: 'local' }
}
const imagenesDe = async (placa: string) => (await enBase<Imagen[]>('readonly', (s) => s.index('placa').getAll(placa))).sort((a, b) => a.orden - b.orden)
/** Fotos guardadas en este teléfono (navegador o app instalada) para un vehículo: las usa «pasar al servidor». */
export const imagenesLocales = (placa: string) => imagenesDe(placa).catch(() => [] as Imagen[])

export function repositorioLocal(): Repositorio {
  const canal = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('ap-catalogo') : null
  const avisar = (e: Evento) => canal?.postMessage(e)
  const fotosDe = async (placa: string) => (await imagenesDe(placa)).map(aFoto)
  return {
    tipo: 'local',
    async cargar() {
      const unidades = leerUnidadesLocales()
      const todas = await enBase<Imagen[]>('readonly', (s) => s.getAll()).catch(() => [] as Imagen[])
      const fotos: Record<string, Foto[]> = {}
      for (const i of todas.sort((a, b) => a.orden - b.orden)) (fotos[i.placa] ??= []).push(aFoto(i))
      return { unidades, fotos }
    },
    async guardar(u) {
      const l = leerUnidadesLocales()
      const i = l.findIndex((x) => x.placa === u.placa)
      if (i >= 0) l[i] = u; else l.push(u)
      escribirUnidades(l)
      avisar({ tipo: 'unidad', unidad: u })
    },
    async borrar(placa) {
      escribirUnidades(leerUnidadesLocales().filter((x) => x.placa !== placa))
      const ids = (await imagenesDe(placa)).map((i) => i.id)
      await enBase('readwrite', (s) => { ids.forEach((id) => s.delete(id)) })
      avisar({ tipo: 'borrada', placa })
    },
    async subirFotos(placa, archivos, alIlegible) {
      const ya = await imagenesDe(placa)
      const libres = Math.max(0, MAX_FOTOS - ya.length)
      let orden = ya.length ? Math.max(...ya.map((i) => i.orden)) + 1 : 0
      const nuevas: Imagen[] = []
      for (const a of archivos.slice(0, libres)) {
        const blob = await prepararSiSeLee(a, alIlegible)
        if (blob) nuevas.push({ id: crypto.randomUUID().replace(/-/g, ''), placa, orden: orden++, blob })
      }
      await enBase('readwrite', (s) => { nuevas.forEach((n) => s.put(n)) })
      avisar({ tipo: 'fotos', placa, fotos: [] }) // las otras pestañas leen las fotos de la base (los object URL no se comparten)
      return fotosDe(placa)
    },
    async borrarFoto(placa, id) {
      await enBase('readwrite', (s) => s.delete(id))
      soltarFoto(id)
      avisar({ tipo: 'fotos', placa, fotos: [] })
      return fotosDe(placa)
    },
    async ordenarFotos(placa, ids) {
      const imgs = await imagenesDe(placa)
      await enBase('readwrite', (s) => { imgs.forEach((i) => s.put({ ...i, orden: ids.indexOf(i.id) < 0 ? 999 : ids.indexOf(i.id) })) })
      avisar({ tipo: 'fotos', placa, fotos: [] })
      return fotosDe(placa)
    },
    escuchar(alCambiar, alEstado) {
      alEstado('local')
      if (!canal) return () => {}
      const f = async (m: MessageEvent<Evento>) => {
        const e = m.data
        alCambiar(e.tipo === 'fotos' ? { ...e, fotos: await fotosDe(e.placa) } : e)
      }
      canal.addEventListener('message', f)
      return () => canal.removeEventListener('message', f)
    },
  }
}

// ───────────────────────── En el servidor propio (con cola sin conexión) ─────────────────────────

// «enviada»: ya salió al servidor al menos una vez. Su contenido no cambia más: el servidor recuerda cada identificador
// (un reintento recibe la misma respuesta), así que un cambio nuevo va SIEMPRE en una operación con identificador nuevo.
interface OpBase { id: string; servidor: string; placa: string; orden: number; intentos: number; enviada?: boolean; rechazo?: { motivo: string; cuando: string } }
/** Un cambio guardado en el teléfono hasta que el servidor lo confirma. «original»: la versión del servidor sobre la
 * que se hizo el cambio (para combinar con lo que otro teléfono cambió mientras tanto). */
type Operacion =
  | (OpBase & { tipo: 'guardar'; unidad: Unidad; base: number; original: Unidad | null; conflicto?: { servidor: Unidad | null; campos: string[]; mensaje: string; propuesta: Unidad | null } })
  // base/fotos: la versión y las fotos que la persona VEÍA al quitarlo (lo que llegue después de otro teléfono no cuenta)
  | (OpBase & { tipo: 'borrar'; base?: number; fotos?: string[] })
  | (OpBase & { tipo: 'foto'; blob: Blob; sha256: string; huella: string | null })
  | (OpBase & { tipo: 'borrarFoto'; foto: string })
  | (OpBase & { tipo: 'ordenar'; ids: string[] })
  // Pedido de una versión anterior (ajuste manual del encuadre, quitado en v0.33: el encuadre es solo automático). Si quedó
  // en la cola de algún teléfono se descarta sin enviarlo.
  | (OpBase & { tipo: 'encuadre' })
// «generacion» cambia cuando el servidor se restaura a un punto: entonces el historial incremental ya no sirve y se recarga todo
interface Espejo { clave: string; unidades: Unidad[]; fotos: Record<string, Foto[]>; hasta: number; guardado: string; generacion?: string }

/** Sin conexión con el servidor (red caída, sin señal, servidor apagado): el cambio queda en la cola. */
class ErrorRed extends Error {}
const OTRO_RESPONDE = 'Respondió otra cosa, no el servidor del negocio (¿el Wi-Fi pide iniciar sesión?). Se reintenta solo.'
/** El servidor respondió, pero no puede atender AHORA (clave cambiada 401, freno 429, reinicio o puerta caída 5xx): el
 * cambio se conserva y se reintenta. Solo un rechazo por datos no válidos (400, 404, 413…) saca un cambio de la cola. */
class ErrorReintentable extends Error {
  estado: number
  constructor(mensaje: string, estado: number) { super(mensaje); this.estado = estado }
}
/** Un 403 de la puerta se reintenta; el 403 «solo el administrador» (v0.43, roles) no: reintentarlo no cambia nada, así
 *  que el cambio va a «No aceptados» con su motivo (no se pierde: el administrador puede hacerlo desde su teléfono). */
const reintentable = (estado: number, j?: { soloAdministrador?: boolean } | null) =>
  estado === 401 || (estado === 403 && !j?.soloAdministrador) || estado === 408 || estado === 425 || estado === 429 || estado >= 500
async function comprobar(r: Response, permitir404 = false): Promise<void> {
  if (r.ok || (permitir404 && r.status === 404)) return
  const j = await r.json().catch(() => null)
  const mensaje = String(j?.error ?? `El servidor respondió ${r.status}`)
  throw reintentable(r.status, j) ? new ErrorReintentable(mensaje, r.status) : new Error(mensaje)
}

const IGNORAR = new Set(['actualizado', 'edicion', 'vendidoEl'])
const igual = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null)
const SIN_ANOTAR = new Set<string>(CAMPOS_ATENCION)
/** Que falte «decirVendido» (copia guardada antes del contrato 12, servidor anterior) es lo mismo que sin marcar, no un cambio. Igual con
 *  los del contrato 15: vacío y ausente son «sin anotar» (el servidor no guarda los vacíos). */
const valor = (u: Record<string, unknown>, k: string) => (k === 'decirVendido' ? u[k] === true
  : SIN_ANOTAR.has(k) && (!u[k] || (Array.isArray(u[k]) && !u[k].length)) ? null : u[k])
/** ¿El servidor respondió «guardado» pero descartó un dato que no conoce? (es de una versión anterior) */
export const seDescarto = (mia: Unidad, guardada: Partial<Unidad>) => (seDiceVendido(mia) && guardada.decirVendido === undefined)
  || CAMPOS_ATENCION.some((k) => valor(mia as unknown as Record<string, unknown>, k) !== null && guardada[k] === undefined)
/** Campos en los que «a» y «b» difieren (sin contar lo que pone el servidor). */
export function camposDistintos(a: Unidad, b: Unidad | null): string[] {
  const x = a as unknown as Record<string, unknown>, y = (b ?? {}) as Record<string, unknown>
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((k) => !IGNORAR.has(k) && !igual(valor(x, k), valor(y, k))).sort()
}
/**
 * Combina tres versiones: lo que este teléfono cambió (mía frente a original) y lo que cambió otro (servidor frente a
 * original). Si tocaron campos distintos, se juntan los dos cambios; si tocaron el mismo campo con valores distintos,
 * ese campo es un conflicto para que la persona elija (nunca gana solo el último).
 */
// Los pone el sistema, no la persona: no se le pregunta cuál queda (alta = la más antigua; consulta oficial = la del servidor)
const DEL_SISTEMA = new Set(['agregado', 'consulta', 'amt', 'error'])
export function combinar(mia: Unidad, original: Unidad, servidor: Unidad): { unida: Unidad; choques: string[] } {
  const mios = camposDistintos(mia, original), suyos = new Set(camposDistintos(servidor, original))
  const m = mia as unknown as Record<string, unknown>, s = servidor as unknown as Record<string, unknown>
  const choques = mios.filter((k) => suyos.has(k) && !igual(valor(m, k), valor(s, k)) && !DEL_SISTEMA.has(k))
  const unida = { ...servidor } as unknown as Record<string, unknown>
  for (const k of mios) if (!choques.includes(k) && !(DEL_SISTEMA.has(k) && suyos.has(k))) unida[k] = m[k]
  if (m.agregado && s.agregado && String(m.agregado) < String(s.agregado)) unida.agregado = m.agregado
  return { unida: unida as unknown as Unidad, choques }
}

const ordenarSegun = (fotos: Foto[], ids: string[]) =>
  [...fotos].sort((a, b) => (ids.indexOf(a.id) < 0 ? 999 : ids.indexOf(a.id)) - (ids.indexOf(b.id) < 0 ? 999 : ids.indexOf(b.id)))
let secuencia = 0

/** Un cambio de fotos que espera en la cola de este teléfono. */
export type CambioFotos = { tipo: 'foto'; foto: Foto } | { tipo: 'borrarFoto'; id: string } | { tipo: 'ordenar'; ids: string[] }

/** Las fotos de un vehículo como las ve este teléfono: las del servidor con un cambio de la cola encima. «ya» recuerda, entre un
 *  cambio y otro, las fotos de la cola que el servidor YA guardó: su aviso llega antes de que la cola se entere, y sin esto la misma
 *  foto salía dos veces por un instante, las demás se corrían y un toque caía en otra (RC-13). */
export function aplicarCambioFotos(fotos: Foto[], c: CambioFotos, ya: Map<string, string>): Foto[] {
  const deVerdad = (id: string) => ya.get(id) ?? id
  if (c.tipo === 'borrarFoto') return fotos.filter((f) => f.id !== deVerdad(c.id))
  if (c.tipo === 'ordenar') return ordenarSegun(fotos, c.ids.map(deVerdad))
  const guardada = c.foto.sha256 ? fotos.find((f) => f.estado === 'verificada' && f.sha256 === c.foto.sha256) : undefined
  if (!guardada) return [...fotos, c.foto]
  ya.set(c.foto.id, guardada.id)
  return fotos
}

export function repositorioServidor(c: ConfigServidor): Repositorio {
  const base = c.url.replace(/\/+$/, '')
  const cliente = crypto.randomUUID()
  const urlServidor = (u: string) => (/^https?:/.test(u) ? u : base + u)
  const absoluta = (f: Foto): Foto => ({ ...f, url: urlServidor(f.url), ...(f.procesada?.estado === 'lista' ? { procesada: { ...f.procesada, url: urlServidor(f.procesada.url) } } : {}) })
  let alCambiarUI: ((e: Evento) => void) | null = null
  let alEstadoUI: ((e: EstadoConexion) => void) | null = null
  let espejo: Espejo | null = null
  let procesando = false, otraVez = false, enVuelo: string | null = null
  // Veces que este teléfono supo algo del servidor: un cambio propio que aceptó o el aviso de otro teléfono. Si cambia mientras se
  // espera una respuesta, esa respuesta puede ser anterior y mostraría deshecho lo que ya se sabía (RC-21)
  let novedades = 0
  // Cambios que se están anotando en la cola: una lista que se arma en ese instante los espera; si no, salía sin ellos y
  // borraba de la pantalla lo recién agregado (los avisos de cambios propios no se atienden, así que nada lo corregía) (RC-20)
  let cambios = 0, anotado: Promise<unknown> = Promise.resolve()
  const anotar = <T,>(f: () => Promise<T>): Promise<T> => { cambios++; const p = f(); anotado = Promise.allSettled([anotado, p]); return p }
  let estado: EstadoConexion = 'conectando'
  // El servidor del teléfono tiene un contrato ANTERIOR al de esta app (p. ej., se publicó la app y el servidor aún no se
  // actualizó): la cola espera guardada en el teléfono en vez de mandar algo que ese servidor no entiende
  let servidorAtrasado = false, contratoRevisado = 0
  const fijarEstado = (e: EstadoConexion) => { estado = e; alEstadoUI?.(e) }
  const rechazos: string[] = []

  // El tiempo límite cubre TODO el pedido, también leer la respuesta: antes el reloj se paraba al llegar las cabeceras y, con
  // señal débil, los 674 KB del catálogo podían quedarse a medio bajar para siempre («Cargando el catálogo…» sin fin, RC-25).
  // Abortar después de leerla no hace nada.
  async function pedirCrudo(ruta: string, init: RequestInit = {}, ms = 30000): Promise<Response> {
    const corte = new AbortController()
    const reloj = setTimeout(() => corte.abort(), ms)
    try {
      const r = await fetch(base + ruta, { ...init, signal: corte.signal, headers: { ...cabecerasServidor(c), 'X-Cliente': cliente, ...(init.headers as Record<string, string>) } })
      // Una página web con «200» no es el servidor del negocio (portal del Wi-Fi, aviso del túnel): si se tomaba como un «sí», el
      // cambio salía de la cola sin haberse guardado (RC-34)
      if (r.ok && /text\/html/i.test(r.headers.get('Content-Type') ?? '')) throw new ErrorRed(OTRO_RESPONDE)
      return r
    } catch (e) {
      clearTimeout(reloj)
      throw e instanceof ErrorRed ? e : new ErrorRed('Sin conexión con el servidor del negocio.')
    }
  }
  /** El JSON de una respuesta aceptada. Vacía, cortada (señal o tiempo límite) o sin sentido es falta de conexión: se trabaja
   *  con la copia, el cambio sigue en la cola y se reintenta (con el mismo X-Operacion el servidor no lo repite). */
  async function cuerpo<T>(r: Response): Promise<T> {
    const j = await r.json().catch(() => null)
    if (!j || typeof j !== 'object') throw new ErrorRed('La respuesta del servidor llegó incompleta (señal débil). Se reintenta sola.')
    return j as T
  }
  async function pedir<T>(ruta: string, init: RequestInit = {}, ms = 30000): Promise<T> {
    const r = await pedirCrudo(ruta, init, ms)
    if (!r.ok) await comprobar(r)
    return cuerpo<T>(r)
  }
  const pedirFotos = async (placa: string) => {
    const l = await pedir<Foto[]>(`/fotos/${placa}`)
    if (!Array.isArray(l)) throw new ErrorRed(OTRO_RESPONDE)
    return l
  }

  // ── copia de lectura (lo último que se supo del servidor) ──
  const leerEspejo = () => enAlmacen<Espejo | undefined>(ESPEJO, 'readonly', (s) => s.get(base)).then((e) => catalogoValido(e) ?? undefined).catch(() => undefined)
  const escribirEspejo = (e: Espejo) => enAlmacen(ESPEJO, 'readwrite', (s) => s.put({ ...e, guardado: new Date().toISOString() })).catch(() => {})
  async function espejoActual(): Promise<Espejo> {
    return (espejo ??= (await leerEspejo()) ?? { clave: base, unidades: [], fotos: {}, hasta: 0, guardado: '' })
  }
  async function fijarUnidad(u: Unidad) { novedades++; const e = await espejoActual(); e.unidades = [...e.unidades.filter((x) => x.placa !== u.placa), u]; await escribirEspejo(e) }
  async function quitarUnidad(placa: string) { novedades++; const e = await espejoActual(); e.unidades = e.unidades.filter((x) => x.placa !== placa); delete e.fotos[placa]; await escribirEspejo(e) }
  async function fijarFotos(placa: string, fotos: Foto[]) { novedades++; const e = await espejoActual(); e.fotos[placa] = fotos; await escribirEspejo(e) }

  // ── cola ──
  // Fotos que este teléfono subió: identificador en la cola → en el servidor. La pantalla puede mostrar el de la cola un momento
  // más, y un toque en ese momento («Quitar», «Hacer principal») tiene que valer para la foto ya guardada (RC-14)
  const guardadas = new Map<string, string>()
  const idReal = (id: string) => guardadas.get(id) ?? id
  // También lo que quedó en cola con la dirección ANTERIOR de la misma puerta (la app la renombra sola): no queda varado
  const deEsteServidor = (o: Operacion) => o.servidor === base || mismaPuertaConOtroNombre(o.servidor)
  const opsDe = async () => (await enAlmacen<Operacion[]>(COLA, 'readonly', (s) => s.getAll()).catch(() => [] as Operacion[]))
    .filter(deEsteServidor).map((o) => (o.servidor === base ? o : { ...o, servidor: base })).sort((a, b) => a.orden - b.orden)
  const ponerOp = (o: Operacion) => enAlmacen(COLA, 'readwrite', (s) => s.put(o))
  const quitarOp = (id: string) => enAlmacen(COLA, 'readwrite', (s) => s.delete(id))
  /** Toma un cambio para enviarlo: en UN solo paso lee el que está AHORA en la cola y lo marca (desde ahí su contenido ya no
   *  cambia). Entre leer la lista y enviar, la persona pudo quitarlo o cambiarlo: si ya no está, no se envía; si cambió, sale lo
   *  último. Antes se volvía a escribir la copia leída: una foto recién quitada se subía igual y una edición se perdía (RC-17). */
  async function tomarOp(id: string): Promise<Operacion | undefined> {
    let tomada: Operacion | undefined
    await enAlmacen(COLA, 'readwrite', (s) => {
      const r = s.get(id) as IDBRequest<Operacion | undefined>
      r.onsuccess = () => {
        if (!r.result) return
        tomada = { ...r.result, servidor: base, enviada: true }
        s.put(tomada)
      }
    })
    return tomada
  }
  const nueva = (placa: string) => ({ id: crypto.randomUUID(), servidor: base, placa, orden: Date.now() * 1000 + (secuencia++ % 1000), intentos: 0 })

  /** El catálogo como lo ve este teléfono: lo del servidor con los cambios aún en la cola encima. */
  async function superponer(e: Espejo, ops?: Operacion[]): Promise<Datos> {
    ops ??= await opsDe() // antes que las unidades: lo que sale de la cola ya está en ellas
    const unidades = new Map(e.unidades.map((u) => [u.placa, u]))
    const fotos: Record<string, Foto[]> = Object.fromEntries(Object.entries(e.fotos).map(([p, l]) => [p, l.map((f) => ({ ...absoluta(f), estado: 'verificada' as const }))]))
    const ya = new Map<string, string>()
    const cambiar = (placa: string, c: CambioFotos) => { fotos[placa] = aplicarCambioFotos(fotos[placa] ?? [], c, ya) }
    for (const o of ops) {
      if (o.rechazo) continue // no aceptado: se ve lo del servidor; el cambio espera en «No aceptados»
      if (o.tipo === 'guardar') { if (!o.conflicto) unidades.set(o.placa, o.unidad) }
      else if (o.tipo === 'borrar') { unidades.delete(o.placa); delete fotos[o.placa] }
      else if (o.tipo === 'foto') {
        cambiar(o.placa, { tipo: 'foto', foto: { id: o.id, placa: o.placa, orden: 999, url: urlDeFoto(o.id, o.blob), sha256: o.sha256, huella: o.huella, estado: enVuelo === o.id ? 'subiendo' : 'pendiente' } })
      } else if (o.tipo === 'borrarFoto') cambiar(o.placa, { tipo: 'borrarFoto', id: o.foto })
      else if (o.tipo === 'encuadre') continue
      else cambiar(o.placa, { tipo: 'ordenar', ids: o.ids })
    }
    return { unidades: [...unidades.values()].map(normalizarUnidad), fotos }
  }
  /** El catálogo para dibujarlo entero: si mientras se armaba la persona tocó algo, se vuelve a armar con ese cambio (RC-20). */
  async function alDia(): Promise<Datos> {
    for (;;) {
      const vistos = cambios
      await anotado
      const datos = await superponer(await espejoActual())
      if (vistos === cambios) return datos
    }
  }
  const fotosVista = async (placa: string) => (await superponer(await espejoActual())).fotos[placa] ?? []

  async function avisarCola() {
    const ops = await opsDe()
    const conflictos: Conflicto[] = ops.flatMap((o) => (o.tipo === 'guardar' && o.conflicto
      ? [{ id: o.id, placa: o.placa, mia: o.unidad, servidor: o.conflicto.servidor, campos: o.conflicto.campos, mensaje: o.conflicto.mensaje, propuesta: o.conflicto.propuesta }] : []))
    const noAceptados: NoAceptado[] = ops.filter((o) => o.rechazo).map((o) => ({ id: o.id, placa: o.placa, tipo: o.tipo, motivo: o.rechazo!.motivo }))
    const activos = ops.filter((o) => !o.rechazo)
    alCambiarUI?.({ tipo: 'cola', pendientes: activos.length - conflictos.length, placas: [...new Set(activos.map((o) => o.placa))], conflictos, rechazos: rechazos.splice(0), noAceptados, servidorAnterior: servidorAtrasado })
  }

  /** Un «quitar» en cola de ese vehículo: su base pasa a incluir lo que ESTE teléfono acaba de confirmar (datos o foto). */
  async function ajustarQuitar(placa: string, propio: { edicion?: number; foto?: string }) {
    for (const q of await opsDe()) {
      if (q.tipo !== 'borrar' || q.placa !== placa) continue
      await ponerOp({ ...q, base: propio.edicion ?? q.base, fotos: propio.foto && q.fotos ? [...q.fotos, propio.foto] : q.fotos })
    }
  }

  /** Una foto de la cola ya está en el servidor: en los cambios que la nombran (orden, quitarla) pasa a llevar el identificador del servidor. */
  async function ajustarIdFoto(placa: string, idCola: string, idServidor: string) {
    guardadas.set(idCola, idServidor)
    for (const q of await opsDe()) {
      if (q.placa !== placa) continue
      if (q.tipo === 'ordenar' && q.ids.includes(idCola)) await ponerOp({ ...q, ids: q.ids.map(idReal) })
      else if (q.tipo === 'borrarFoto' && q.foto === idCola) await ponerOp({ ...q, foto: idServidor })
    }
  }

  /** Envía una operación. 'listo': confirmada (o guardada como conflicto); 'otra-vez': se combinó y hay que reenviarla. */
  async function enviar(o: Operacion): Promise<'listo' | 'otra-vez'> {
    const cab: Record<string, string> = { 'X-Operacion': o.id }
    if (o.tipo === 'guardar') {
      const r = await pedirCrudo(`/catalogo/${o.placa}`, { method: 'PUT', body: JSON.stringify(o.unidad), headers: { ...cab, 'Content-Type': 'application/json', 'X-Edicion-Base': String(o.base) } })
      const j = await r.json().catch(() => null)
      if (r.status === 409 && j?.conflicto) {
        const servidor = (j.actual ?? null) as Unidad | null
        if (servidor) await fijarUnidad(servidor); else await quitarUnidad(o.placa)
        if (servidor && o.original && o.intentos < 5) {
          const { unida, choques } = combinar(o.unidad, o.original, servidor)
          if (!choques.length) { // otro teléfono cambió otros datos: se juntan los dos cambios y se reenvían como operación NUEVA
            await quitarOp(o.id)
            await ponerOp({ ...o, id: crypto.randomUUID(), enviada: false, unidad: unida, base: Number(servidor.edicion ?? 0), original: servidor, intentos: o.intentos + 1 })
            return 'otra-vez'
          }
          // Lo que no choca ya va combinado en la propuesta; la persona elige solo los datos que tocaron los dos
          await ponerOp({ ...o, conflicto: { servidor, campos: choques, mensaje: String(j.error ?? 'Otro teléfono cambió los mismos datos.'), propuesta: unida } })
        } else await ponerOp({ ...o, conflicto: { servidor, campos: (j.campos as string[]) ?? [], mensaje: String(j.error ?? 'Conflicto con el servidor.'), propuesta: servidor } })
        const vista = (await superponer(await espejoActual())).unidades.find((x) => x.placa === o.placa)
        if (vista) alCambiarUI?.({ tipo: 'unidad', unidad: vista }); else alCambiarUI?.({ tipo: 'borrada', placa: o.placa })
        return 'listo'
      }
      if (!r.ok) {
        const mensaje = String(j?.error ?? `El servidor respondió ${r.status}`)
        throw reintentable(r.status, j) ? new ErrorReintentable(mensaje, r.status) : new Error(mensaje)
      }
      if (!j?.placa) throw new ErrorRed(OTRO_RESPONDE) // sin el vehículo en la respuesta no hay prueba de que se guardó
      const guardada = j as Unidad
      await fijarUnidad(guardada)
      // Un servidor anterior responde que guardó y descarta lo que no conoce (contrato 12: «se puede decir que se vendió»; contrato 15:
      // detalles, visita…): lo demás ya quedó, pero eso sigue por subir (operación NUEVA sobre la versión recién guardada) hasta que el servidor se actualice
      const sinLaMarca = seDescarto(o.unidad, guardada)
      if (sinLaMarca) await ponerOp({ ...o, id: crypto.randomUUID(), enviada: false, base: Number(guardada.edicion ?? 0), original: guardada })
      await quitarOp(o.id)
      await ajustarQuitar(o.placa, { edicion: Number(guardada.edicion ?? 0) }) // un cambio PROPIO confirmado no cuenta como ajeno
      if (sinLaMarca) { await revisarContrato(); throw new ErrorReintentable('El servidor del negocio es de una versión anterior: hay que actualizarlo.', 500) }
      // Solo si el servidor lo combinó con otros datos se redibuja (así no se pisa lo que la persona sigue escribiendo)
      if (camposDistintos(guardada, o.unidad).length) alCambiarUI?.({ tipo: 'unidad', unidad: normalizarUnidad(guardada) })
      return 'listo'
    }
    if (o.tipo === 'borrar') {
      // Con la versión y las fotos que este teléfono conocía: si otro teléfono lo cambió o le subió fotos después, el
      // servidor no lo quita (409) y el vehículo vuelve a verse con lo nuevo; quitarlo igual queda a un toque (Reintentar)
      const e = await espejoActual()
      const base = o.base ?? e.unidades.find((x) => x.placa === o.placa)?.edicion ?? 0
      const fotosVistas = o.fotos ?? (e.fotos[o.placa] ?? []).map((f) => f.id)
      const r = await pedirCrudo(`/catalogo/${o.placa}`, { method: 'DELETE', headers: { ...cab, 'X-Edicion-Base': String(base), 'X-Fotos-Base': fotosVistas.join(',') } })
      if (r.status === 409) {
        const j = await r.json().catch(() => null)
        if (j?.actual) {
          await fijarUnidad(j.actual as Unidad)
          await fijarFotos(o.placa, await pedirFotos(o.placa))
          alCambiarUI?.({ tipo: 'unidad', unidad: normalizarUnidad(j.actual as Unidad) })
          alCambiarUI?.({ tipo: 'fotos', placa: o.placa, fotos: await fotosVista(o.placa) })
        }
        throw new Error(String(j?.error ?? 'Otro teléfono lo cambió después: no se quitó.'))
      }
      await comprobar(r, true)
      if (r.ok) await cuerpo(r)
      await quitarUnidad(o.placa)
    } else if (o.tipo === 'foto') {
      // Con sus huellas: el servidor comprueba que llegó completa y no guarda dos veces la misma foto
      const r = await pedirCrudo(`/fotos/${o.placa}`, { method: 'POST', body: o.blob, headers: { ...cab, 'Content-Type': 'image/jpeg', ...(o.sha256 ? { 'X-Sha256': o.sha256 } : {}), ...(o.huella ? { 'X-Huella': o.huella } : {}) } }, 180000)
      if (r.status === 400 && o.intentos < 3) {
        // «Llegó incompleta» es un problema de transporte (señal mala), no de la foto: se reintenta hasta 3 veces
        const j = await r.json().catch(() => null)
        if (/incompleta/i.test(String(j?.error ?? ''))) {
          // Como operación nueva: con el mismo X-Operacion el servidor repetiría el «llegó incompleta»
          await quitarOp(o.id)
          await ponerOp({ ...o, id: crypto.randomUUID(), enviada: false, intentos: o.intentos + 1 })
          throw new ErrorReintentable(String(j.error), 500)
        }
        throw new Error(String(j?.error ?? `El servidor respondió ${r.status}`))
      }
      await comprobar(r)
      const subida = await cuerpo<{ id?: string }>(r)
      if (subida.id) { await ajustarQuitar(o.placa, { foto: String(subida.id) }); await ajustarIdFoto(o.placa, o.id, String(subida.id)) }
    } else if (o.tipo === 'borrarFoto') {
      const r = await pedirCrudo(`/fotos/${o.placa}/${o.foto}`, { method: 'DELETE', headers: cab })
      await comprobar(r, true)
      if (r.ok) await cuerpo(r)
    } else if (o.tipo === 'encuadre') {
      // pedido viejo de ajuste manual: no se envía, solo se quita de la cola
    } else {
      const r = await pedirCrudo(`/fotos/${o.placa}/orden`, { method: 'PUT', body: JSON.stringify({ ids: o.ids }), headers: { ...cab, 'Content-Type': 'application/json' } })
      await comprobar(r)
      await cuerpo(r)
    }
    novedades++ // aceptado: lo que se hubiera pedido antes puede no traerlo
    await quitarOp(o.id)
    if (o.tipo !== 'borrar') {
      await fijarFotos(o.placa, await pedirFotos(o.placa))
      soltarFoto(o.id)
      alCambiarUI?.({ tipo: 'fotos', placa: o.placa, fotos: await fotosVista(o.placa) })
    }
    return 'listo'
  }

  /** Envía la cola en orden (una operación a la vez). Sin red se detiene y queda todo guardado para después. */
  async function revisarContrato(): Promise<void> {
    contratoRevisado = Date.now()
    try {
      const j = await (await pedirCrudo('/salud', {}, 8000)).json().catch(() => null)
      const suyo = Number(j?.contrato ?? 0)
      const antes = servidorAtrasado
      servidorAtrasado = suyo < contrato.version
      if (servidorAtrasado && !antes) alCambiarUI?.({ tipo: 'aviso', texto: 'El servidor del negocio tiene una versión anterior a esta app: se pone al día solo en unos minutos (o en el panel: Actualizar). Tus cambios esperan guardados en este teléfono y se envían después.' })
      if (!servidorAtrasado && antes) void procesar()
    } catch { /* sin conexión: ya se ve en el estado */ }
  }

  async function procesar(): Promise<void> {
    if (procesando) { otraVez = true; return }
    if (servidorAtrasado) { void avisarCola(); return } // espera guardado, pero la pantalla sabe que hay cambios por subir
    procesando = true
    // Una sola página a la vez envía la cola (AutoPublicador y el catálogo abiertos comparten la misma): si otra ya la está
    // enviando, esta no hace nada (no se manda dos veces ni se pisa una combinación); la otra la vacía
    let soltar: () => void = () => {}
    if (navigator.locks) {
      const tengo = await new Promise<boolean>((ok) => {
        void navigator.locks.request(`ap-cola ${base}`, { ifAvailable: true }, (cerrojo) => {
          if (!cerrojo) { ok(false); return }
          ok(true)
          return new Promise<void>((fin) => { soltar = fin })
        })
      })
      // La otra página la está enviando: se vuelve a mirar en un momento (lo recién agregado no espera al reintento de 20 s)
      if (!tengo) { procesando = false; window.setTimeout(() => void procesar(), 1500); return }
    }
    try {
      // Vehículos cuyo cambio el servidor no pudo atender en esta vuelta (error del servidor con ESE cambio): se reintentan
      // en la próxima, sin frenar los cambios de los demás vehículos
      const saltar = new Set<string>()
      for (;;) {
        const ops = await opsDe()
        const enConflicto = new Set(ops.filter((o) => o.tipo === 'guardar' && o.conflicto).map((o) => o.placa))
        const siguiente = ops.find((x) => !x.rechazo && !enConflicto.has(x.placa) && !saltar.has(x.placa))
        if (!siguiente) break
        enVuelo = siguiente.id
        const o = await tomarOp(siguiente.id).catch((e: Error) => { enVuelo = null; throw e })
        if (!o) { enVuelo = null; continue } // se quitó mientras tanto
        if (o.tipo === 'foto') alCambiarUI?.({ tipo: 'fotos', placa: o.placa, fotos: await fotosVista(o.placa) })
        try {
          await enviar(o)
          novedades++
          if (estado === 'sin-conexion') fijarEstado('conectado') // la red volvió aunque el tiempo real no se haya cortado
        } catch (e) {
          if (e instanceof ErrorRed) { fijarEstado('sin-conexion'); break }
          // El servidor respondió pero no puede atender ahora: el cambio se queda y se reintenta (cada 20 s o al reconectar)
          if (e instanceof ErrorReintentable) {
            if (e.estado === 401 || e.estado === 429) { fijarEstado('clave-incorrecta'); break } // nada pasará con esta clave
            if (e.estado >= 502 && e.estado <= 504) { fijarEstado('sin-conexion'); break } // servidor caído o reiniciándose
            saltar.add(o.placa); continue // error del servidor con este cambio: se conserva y se reintenta luego
          }
          // El servidor no lo acepta (p. ej., más de 15 fotos, vehículo quitado): se avisa y queda en «No aceptados» con sus
          // datos y su foto hasta que la persona decida (reintentar o descartar); nunca se borra solo
          rechazos.push(`${o.placa}: ${(e as Error).message}`)
          await ponerOp({ ...o, rechazo: { motivo: (e as Error).message, cuando: new Date().toISOString() } })
          if (estado === 'sin-conexion') fijarEstado('conectado') // el servidor respondió: hay conexión aunque no lo aceptó
          if (o.tipo === 'foto') alCambiarUI?.({ tipo: 'fotos', placa: o.placa, fotos: await fotosVista(o.placa) })
        } finally { enVuelo = null }
      }
    } finally {
      procesando = false
      soltar()
      await avisarCola()
      if (otraVez) { otraVez = false; void procesar() }
    }
  }

  type Cambios = { completo?: boolean; hasta: number; generacion?: string; unidades?: Unidad[]; borradas?: string[]; fotos?: Record<string, Foto[]> }
  const pedirCambios = async (desde: number): Promise<Cambios> => {
    const d = await pedir<Cambios>(`/catalogo/cambios?desde=${desde}`)
    if (d.completo) return d
    const limpio = typeof d.hasta === 'number' ? catalogoValido({ unidades: d.unidades ?? [], fotos: d.fotos ?? {} }) : null
    if (!limpio) throw new ErrorRed(OTRO_RESPONDE)
    return { ...d, ...limpio }
  }

  /** Al reconectar: primero se envía lo pendiente y luego se trae SOLO lo que cambió (sincronización incremental). */
  async function sincronizar() {
    await procesar()
    const e = await espejoActual()
    if (!e.hasta) { alCambiarUI?.({ tipo: 'todo' }); return }
    try {
      let antes = novedades, d = await pedirCambios(e.hasta)
      for (let n = 0; n < 3 && novedades !== antes; n++) { antes = novedades; d = await pedirCambios(e.hasta) } // respuesta vieja (RC-21)
      // El servidor se restauró a un punto (otra generación): lo de este teléfono puede tener vehículos que ya no existen
      if (d.completo || (d.generacion && e.generacion && d.generacion !== e.generacion)) { alCambiarUI?.({ tipo: 'todo' }); return }
      if (d.generacion) e.generacion = d.generacion
      for (const u of d.unidades ?? []) await fijarUnidad(u)
      for (const p of d.borradas ?? []) await quitarUnidad(p)
      for (const [p, l] of Object.entries(d.fotos ?? {})) await fijarFotos(p, l)
      e.hasta = d.hasta
      await escribirEspejo(e)
      const vista = await superponer(e)
      for (const u of d.unidades ?? []) { const v = vista.unidades.find((x) => x.placa === u.placa); if (v) alCambiarUI?.({ tipo: 'unidad', unidad: v }) }
      for (const p of d.borradas ?? []) alCambiarUI?.({ tipo: 'borrada', placa: p })
      for (const p of Object.keys(d.fotos ?? {})) alCambiarUI?.({ tipo: 'fotos', placa: p, fotos: vista.fotos[p] ?? [] })
    } catch {
      alCambiarUI?.({ tipo: 'todo' })
    }
  }

  return {
    tipo: 'servidor',
    async copia() {
      const m = espejo ?? await leerEspejo()
      if (!m) return null
      espejo ??= m // si la respuesta del servidor llegó mientras se leía, manda ella
      return alDia()
    },
    async cargar() {
      let antes = novedades
      const enviando = enVuelo !== null
      try {
        const d = catalogoValido(await pedir<{ unidades: Unidad[]; fotos: Record<string, Foto[]>; hasta?: number; generacion?: string }>('/catalogo', {}, 90000)) // todo el catálogo (≈700 KB): con señal débil tarda; la copia del teléfono se ve a los 2,5 s
        if (!d) throw new ErrorRed(OTRO_RESPONDE)
        const nuevo: Espejo = { clave: base, unidades: d.unidades, fotos: d.fotos, hasta: d.hasta ?? 0, guardado: '', generacion: d.generacion }
        // Respuesta vieja (RC-21): antes de mostrarla se le suma solo lo ocurrido desde que el servidor la armó. Si no, lo recién
        // quitado volvía a verse (y lo agregado desaparecía) hasta la siguiente sincronización
        for (let n = 0; n < 3 && nuevo.hasta && novedades !== antes; n++) {
          antes = novedades
          const c = await pedirCambios(nuevo.hasta)
          if (c.completo || c.generacion !== nuevo.generacion) break
          const tocadas = new Set([...(c.unidades ?? []).map((u) => u.placa), ...(c.borradas ?? [])])
          nuevo.unidades = [...nuevo.unidades.filter((u) => !tocadas.has(u.placa)), ...(c.unidades ?? [])]
          for (const p of c.borradas ?? []) delete nuevo.fotos[p]
          Object.assign(nuevo.fotos, c.fotos)
          nuevo.hasta = c.hasta
        }
        espejo = nuevo
        await escribirEspejo(espejo)
      } catch (e) {
        // Sin red, servidor caído, reiniciándose, clave cambiada o una respuesta inesperada (404): con la copia guardada (si la hay)
        const m = await leerEspejo()
        if (!m && !(e instanceof ErrorRed || e instanceof ErrorReintentable)) throw e
        if (!m) throw new Error('Sin conexión con el servidor y aún no hay una copia del catálogo en este teléfono: se cargará al volver la señal.')
        espejo = m
        fijarEstado(e instanceof ErrorReintentable && (e.estado === 401 || e.estado === 429) ? 'clave-incorrecta' : 'sin-conexion')
      }
      const datos = await alDia()
      // Si un cambio de este teléfono llegó al servidor mientras se esperaba la respuesta, ella puede ser anterior a ese cambio
      // y lo mostraría deshecho (los avisos de cambios propios no se atienden): se pide lo ocurrido desde entonces
      void (novedades === antes && !enviando && enVuelo === null ? procesar() : sincronizar())
      return datos
    },
    async guardar(u) {
      await anotar(async () => {
        const ops = await opsDe()
        // Varios cambios seguidos del mismo vehículo que aún NO salieron del teléfono se juntan en uno (con la versión sobre la
        // que se empezó); si ya se intentó enviar, va una operación nueva. Uno en conflicto guarda lo último para elegir.
        const previa = [...ops].reverse().find((o) => o.tipo === 'guardar' && o.placa === u.placa && o.id !== enVuelo && (!o.enviada || !!o.conflicto))
        if (previa?.tipo === 'guardar') await ponerOp({ ...previa, unidad: u })
        else {
          const original = (await espejoActual()).unidades.find((x) => x.placa === u.placa) ?? null
          await ponerOp({ ...nueva(u.placa), tipo: 'guardar', unidad: u, base: Number(original?.edicion ?? 0), original })
        }
      })
      await procesar()
    },
    async borrar(placa) {
      await anotar(async () => {
        for (const o of await opsDe()) if (o.placa === placa && o.id !== enVuelo) await quitarOp(o.id) // lo pendiente de ese vehículo ya no hace falta
        const e = await espejoActual()
        await ponerOp({ ...nueva(placa), tipo: 'borrar', base: Number(e.unidades.find((x) => x.placa === placa)?.edicion ?? 0), fotos: (e.fotos[placa] ?? []).map((f) => f.id) })
      })
      await procesar()
    },
    async subirFotos(placa, archivos, alIlegible) {
      const ops = await opsDe()
      const ya = ((await espejoActual()).fotos[placa]?.length ?? 0) + ops.filter((o) => o.tipo === 'foto' && o.placa === placa).length
      for (const a of archivos.slice(0, Math.max(0, MAX_FOTOS - ya))) {
        const foto = await prepararSiSeLee(a, alIlegible)
        if (!foto) continue
        const [sha, huella] = await Promise.all([sha256Hex(foto), huellaImagen(foto)])
        await ponerOp({ ...nueva(placa), tipo: 'foto', blob: foto, sha256: sha ?? '', huella: huella ?? null })
      }
      await procesar()
      return fotosVista(placa)
    },
    async borrarFoto(placa, id) {
      await anotar(async () => {
        const enCola = (await opsDe()).find((o) => o.tipo === 'foto' && o.id === id)
        if (enCola && enCola.id !== enVuelo) { await quitarOp(id); soltarFoto(id) }
        else await ponerOp({ ...nueva(placa), tipo: 'borrarFoto', foto: idReal(id) })
      })
      await procesar()
      return fotosVista(placa)
    },
    async ordenarFotos(placa, ids) {
      // También las fotos que aún se están subiendo (p. ej., «Hacer principal» de una recién agregada): al subirse cada
      // una, su identificador de la cola se cambia por el del servidor en este orden (ajustarIdFoto)
      await anotar(() => ponerOp({ ...nueva(placa), tipo: 'ordenar', ids: ids.map(idReal) }))
      await procesar()
      return fotosVista(placa)
    },
    async reintentar(id) {
      const o = (await opsDe()).find((x) => x.id === id)
      if (!o) return
      // «Reintentar» un quitar es decidir «quitarlo igual» viendo lo que cambió: va con la versión y las fotos de ahora
      const e = await espejoActual()
      const ahora = o.tipo === 'borrar' ? { base: Number(e.unidades.find((x) => x.placa === o.placa)?.edicion ?? 0), fotos: (e.fotos[o.placa] ?? []).map((f) => f.id) } : {}
      // Operación NUEVA (otro X-Operacion): con el mismo, el servidor repetiría la respuesta ya dada (el rechazo)
      await quitarOp(o.id)
      soltarFoto(o.id)
      await ponerOp({ ...o, ...ahora, id: crypto.randomUUID(), rechazo: undefined, intentos: 0, enviada: false })
      await procesar()
    },
    async descartar(id) {
      const o = (await opsDe()).find((x) => x.id === id)
      if (!o) return
      await quitarOp(id)
      soltarFoto(id)
      await avisarCola()
      alCambiarUI?.({ tipo: 'fotos', placa: o.placa, fotos: await fotosVista(o.placa) })
    },
    async papelera() {
      return pedir<Quitado[]>('/catalogo/papelera')
    },
    async zipMarketplace(placa) {
      const r = await pedirCrudo(`/fotos/${placa}/marketplace.zip`, {}, 120000)
      if (!r.ok) {
        const d = (await r.json().catch(() => null)) as { error?: string } | null
        throw new Error(d?.error ?? `El servidor respondió ${r.status}`)
      }
      return { blob: await r.blob(), nombre: /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') ?? '')?.[1] ?? `${placa}-marketplace.zip`,
        listas: Number(r.headers.get('X-Fotos-Listas') ?? 0), pendientes: Number(r.headers.get('X-Fotos-Pendientes') ?? 0) }
    },
    async automatizacion() {
      return pedir<Automatizacion>('/catalogo/automatizacion')
    },
    async devolver(placa, quitado) {
      await pedir(`/catalogo/papelera/${placa}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Operacion': crypto.randomUUID() }, body: JSON.stringify({ quitado }) })
      alCambiarUI?.({ tipo: 'todo' })
    },
    async resolverConflicto(id, elegida) {
      const o = (await opsDe()).find((x) => x.id === id)
      if (!o || o.tipo !== 'guardar') return
      await quitarOp(id)
      if (elegida) {
        const servidor = o.conflicto?.servidor ?? null
        await ponerOp({ ...nueva(o.placa), tipo: 'guardar', unidad: elegida, base: Number(servidor?.edicion ?? 0), original: servidor })
      }
      await procesar()
      const vista = (await superponer(await espejoActual())).unidades.find((x) => x.placa === o.placa)
      if (vista) alCambiarUI?.({ tipo: 'unidad', unidad: vista })
    },
    escuchar(alCambiar, alEstado) {
      alCambiarUI = alCambiar
      alEstadoUI = alEstado
      let ws: WebSocket | null = null, cerrado = false, espera = 1000, reloj = 0
      const conectar = () => {
        clearTimeout(reloj)
        fijarEstado('conectando')
        // La clave va en el primer mensaje, no en la dirección (quedaría en registros de Cloudflare e intermediarios)
        ws = new WebSocket(`${base.replace(/^http/, 'ws')}/ws`)
        const este = ws
        // Si en 20 s no llega el saludo del servidor (red que deja la conexión colgada, túnel a medias), se cierra y se
        // reintenta: antes la pantalla podía quedarse en «Conectando…» para siempre (RC-25)
        const sinSaludo = window.setTimeout(() => { if (este.readyState !== WebSocket.CLOSED) este.close() }, 20000)
        ws.onopen = () => este.send(JSON.stringify({ tipo: 'clave', clave: c.clave }))
        ws.onmessage = async (m) => {
          if (m.data === 'pong') return
          const e = JSON.parse(String(m.data)) as { tipo: string; origen?: string } & Record<string, unknown>
          if (e.tipo === 'hola') { clearTimeout(sinSaludo); espera = 1000; fijarEstado('conectado'); alCambiar({ tipo: 'procesamiento', procesamiento: e.procesamiento as Procesamiento | undefined }); void revisarContrato().then(() => sincronizar()); return }
          if (e.origen === cliente) return // cambio propio: ya está aplicado en pantalla
          const ev = e as unknown as Evento
          // La copia de lectura se mantiene al día con lo que cambian los otros teléfonos
          if (ev.tipo === 'unidad') await fijarUnidad(ev.unidad)
          else if (ev.tipo === 'borrada') await quitarUnidad(ev.placa)
          else if (ev.tipo === 'fotos') await fijarFotos(ev.placa, ev.fotos)
          if (ev.tipo === 'fotos') alCambiar({ tipo: 'fotos', placa: ev.placa, fotos: await fotosVista(ev.placa) })
          else if (ev.tipo === 'unidad') {
            const v = (await superponer(await espejoActual())).unidades.find((x) => x.placa === ev.unidad.placa)
            alCambiar({ tipo: 'unidad', unidad: v ?? normalizarUnidad(ev.unidad) })
          } else alCambiar(ev)
        }
        ws.onclose = () => {
          clearTimeout(sinSaludo)
          if (cerrado) return
          alCambiar({ tipo: 'procesamiento', procesamiento: null })
          // ¿Se cerró porque el servidor no acepta la clave (401, o 429 tras varios intentos)? Se dice claro y se espera
          // más entre intentos; si no, es la red: se reintenta cada vez más espaciado, hasta 15 s
          void fetch(base + '/catalogo/cambios?desde=2147483647', { headers: cabecerasServidor(c) }) // liviano: solo el estado
            .then((r) => (r.status === 401 || r.status === 429 ? 'clave-incorrecta' as const : 'sin-conexion' as const), () => 'sin-conexion' as const)
            .then((e) => {
              if (cerrado) return
              fijarEstado(e)
              reloj = window.setTimeout(conectar, e === 'clave-incorrecta' ? 120000 : espera)
              espera = Math.min(espera * 2, 15000)
            })
        }
      }
      // Al volver la señal del teléfono no se espera al próximo reintento: se envía la cola y se reconecta si hace falta
      const alVolver = () => {
        if (cerrado) return
        if (servidorAtrasado) void revisarContrato() // ¿ya se actualizó el servidor?
        void sincronizar()
        if (ws?.readyState !== WebSocket.OPEN) { espera = 1000; conectar() }
      }
      addEventListener('online', alVolver)
      // Con cambios en la cola se reintenta cada 20 s (la conexión en tiempo real puede seguir abierta aunque falle la red)
      // Con la clave rechazada se espera más (2 min): reintentar seguido no la arregla y solo suma intentos fallidos
      let ultimoConClaveMala = 0
      const reintento = window.setInterval(() => {
        if (estado === 'clave-incorrecta') { if (Date.now() - ultimoConClaveMala < 120000) return; ultimoConClaveMala = Date.now() }
        if (servidorAtrasado) { if (Date.now() - contratoRevisado > 60000) void revisarContrato(); return }
        void opsDe().then((o) => { if (o.some((x) => !(x.tipo === 'guardar' && x.conflicto))) void procesar() })
      }, 20000)
      conectar()
      void avisarCola()
      return () => { cerrado = true; clearTimeout(reloj); clearInterval(reintento); removeEventListener('online', alVolver); ws?.close(); alCambiarUI = null; alEstadoUI = null }
    },
  }
}

/** El repositorio que corresponde: el servidor propio si está configurado, si no este teléfono. */
export function crearRepositorio(): Repositorio {
  const c = configServidor()
  return c ? repositorioServidor(c) : repositorioLocal()
}
