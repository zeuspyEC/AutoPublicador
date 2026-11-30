// Dónde viven el catálogo y sus fotos. La página usa SIEMPRE esta interfaz, así que funciona igual:
//  · «local»: en este teléfono (localStorage + IndexedDB), con las pestañas sincronizadas al instante (BroadcastChannel)
//  · «servidor»: en el servidor propio (REST + WebSocket), con todos los teléfonos sincronizados al instante
// Migrar = cambiar la dirección del servidor; la app no cambia.
import { configServidor, idDispositivo, type ConfigServidor } from '../servicios/servidorPropio'
import { huellaImagen, sha256Hex } from './huellas'
import { normalizarUnidad, type Unidad } from './inventario'

export interface Foto { id: string; placa: string; orden: number; url: string; sha256?: string | null; huella?: string | null }
export type Evento =
  | { tipo: 'unidad'; unidad: Unidad }
  | { tipo: 'borrada'; placa: string }
  | { tipo: 'fotos'; placa: string; fotos: Foto[] }
  | { tipo: 'todo' } // hay que recargar todo (p. ej., al reconectar)
export type EstadoConexion = 'local' | 'conectado' | 'conectando' | 'sin-conexion' | 'clave-incorrecta'
export interface Datos { unidades: Unidad[]; fotos: Record<string, Foto[]> }

export interface Repositorio {
  tipo: 'local' | 'servidor'
  cargar(): Promise<Datos>
  guardar(u: Unidad): Promise<void>
  borrar(placa: string): Promise<void>
  subirFotos(placa: string, archivos: Blob[]): Promise<Foto[]>
  borrarFoto(placa: string, id: string): Promise<Foto[]>
  ordenarFotos(placa: string, ids: string[]): Promise<Foto[]>
  escuchar(alCambiar: (e: Evento) => void, alEstado: (e: EstadoConexion) => void): () => void
}

export const MAX_FOTOS = 15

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

// ───────────────────────── En este teléfono ─────────────────────────

const CLAVE_UNIDADES = 'ap.catalogo'
const BASE = 'ap-catalogo', VIEJO = 'fotos', IMAGENES = 'imagenes'
interface Imagen { id: string; placa: string; orden: number; blob: Blob }

export const leerUnidadesLocales = (): Unidad[] => {
  try { return (JSON.parse(localStorage.getItem(CLAVE_UNIDADES) ?? '[]') as Unidad[]).map(normalizarUnidad) } catch { return [] }
}
const escribirUnidades = (l: Unidad[]) => { try { localStorage.setItem(CLAVE_UNIDADES, JSON.stringify(l)) } catch { /* sin espacio */ } }

function abrirBase(): Promise<IDBDatabase> {
  return new Promise((ok, mal) => {
    const r = indexedDB.open(BASE, 2)
    r.onupgradeneeded = (e) => {
      const db = r.result
      if (!db.objectStoreNames.contains(IMAGENES)) db.createObjectStore(IMAGENES, { keyPath: 'id' }).createIndex('placa', 'placa')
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

async function enBase<T>(modo: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest | void): Promise<T> {
  const db = await abrirBase()
  return new Promise((ok, mal) => {
    const t = db.transaction(IMAGENES, modo)
    const r = f(t.objectStore(IMAGENES))
    t.oncomplete = () => { ok((r ? r.result : undefined) as T); db.close() }
    t.onerror = () => { mal(t.error); db.close() }
  })
}

const urls = new Map<string, string>() // id → object URL (una por imagen, se reutiliza)
const aFoto = (i: Imagen): Foto => {
  if (!urls.has(i.id)) urls.set(i.id, URL.createObjectURL(i.blob))
  return { id: i.id, placa: i.placa, orden: i.orden, url: urls.get(i.id)! }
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
    async subirFotos(placa, archivos) {
      const ya = await imagenesDe(placa)
      const libres = Math.max(0, MAX_FOTOS - ya.length)
      let orden = ya.length ? Math.max(...ya.map((i) => i.orden)) + 1 : 0
      const nuevas: Imagen[] = []
      for (const a of archivos.slice(0, libres)) nuevas.push({ id: crypto.randomUUID().replace(/-/g, ''), placa, orden: orden++, blob: await prepararFoto(a) })
      await enBase('readwrite', (s) => { nuevas.forEach((n) => s.put(n)) })
      avisar({ tipo: 'fotos', placa, fotos: [] }) // las otras pestañas leen las fotos de la base (los object URL no se comparten)
      return fotosDe(placa)
    },
    async borrarFoto(placa, id) {
      await enBase('readwrite', (s) => s.delete(id))
      const u = urls.get(id); if (u) { URL.revokeObjectURL(u); urls.delete(id) }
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

// ───────────────────────── En el servidor propio ─────────────────────────

export function repositorioServidor(c: ConfigServidor): Repositorio {
  const base = c.url.replace(/\/+$/, '')
  const cliente = crypto.randomUUID()
  const absoluta = (f: Foto): Foto => ({ ...f, url: /^https?:/.test(f.url) ? f.url : base + f.url })
  async function pedir<T>(ruta: string, init: RequestInit = {}): Promise<T> {
    const r = await fetch(base + ruta, { ...init, headers: { 'X-Clave': c.clave, 'X-Cliente': cliente, 'X-Dispositivo': idDispositivo(), ...(init.headers as Record<string, string>) } })
    const j = await r.json().catch(() => null)
    if (!r.ok) throw new Error(j?.error ?? `El servidor respondió ${r.status}`)
    return j as T
  }
  const json = (metodo: string, cuerpo: unknown): RequestInit => ({ method: metodo, body: JSON.stringify(cuerpo), headers: { 'Content-Type': 'application/json' } })
  return {
    tipo: 'servidor',
    async cargar() {
      const d = await pedir<{ unidades: Unidad[]; fotos: Record<string, Foto[]> }>('/catalogo')
      return { unidades: d.unidades.map(normalizarUnidad), fotos: Object.fromEntries(Object.entries(d.fotos).map(([p, l]) => [p, l.map(absoluta)])) }
    },
    async guardar(u) { await pedir(`/catalogo/${u.placa}`, json('PUT', u)) },
    async borrar(placa) { await pedir(`/catalogo/${placa}`, { method: 'DELETE' }) },
    async subirFotos(placa, archivos) {
      for (const a of archivos) {
        const foto = await prepararFoto(a)
        // Con sus huellas: el servidor comprueba que llegó completa y no guarda dos veces la misma foto
        const [sha, huella] = await Promise.all([sha256Hex(foto), huellaImagen(foto)])
        await pedir(`/fotos/${placa}`, { method: 'POST', body: foto, headers: { 'Content-Type': 'image/jpeg', ...(sha ? { 'X-Sha256': sha } : {}), ...(huella ? { 'X-Huella': huella } : {}) } })
      }
      return (await pedir<Foto[]>(`/fotos/${placa}`)).map(absoluta)
    },
    async borrarFoto(placa, id) {
      await pedir(`/fotos/${placa}/${id}`, { method: 'DELETE' })
      return (await pedir<Foto[]>(`/fotos/${placa}`)).map(absoluta)
    },
    async ordenarFotos(placa, ids) { return (await pedir<Foto[]>(`/fotos/${placa}/orden`, json('PUT', { ids }))).map(absoluta) },
    escuchar(alCambiar, alEstado) {
      let ws: WebSocket | null = null, cerrado = false, espera = 1000, reloj = 0
      const conectar = () => {
        alEstado('conectando')
        ws = new WebSocket(`${base.replace(/^http/, 'ws')}/ws?clave=${encodeURIComponent(c.clave)}`)
        ws.onmessage = (m) => {
          if (m.data === 'pong') return
          const e = JSON.parse(String(m.data)) as { tipo: string; origen?: string } & Record<string, unknown>
          if (e.tipo === 'hola') { espera = 1000; alEstado('conectado'); alCambiar({ tipo: 'todo' }); return }
          if (e.origen === cliente) return // cambio propio: ya está aplicado en pantalla
          const ev = e as unknown as Evento
          alCambiar(ev.tipo === 'fotos' ? { ...ev, fotos: ev.fotos.map(absoluta) } : ev.tipo === 'unidad' ? { ...ev, unidad: normalizarUnidad(ev.unidad) } : ev)
        }
        ws.onclose = () => {
          if (cerrado) return
          // ¿Se cerró porque el servidor no acepta la clave (401, o 429 tras varios intentos)? Se dice claro y se espera
          // más entre intentos; si no, es la red: se reintenta cada vez más espaciado, hasta 15 s
          void fetch(base + '/catalogo', { headers: { 'X-Clave': c.clave } })
            .then((r) => (r.status === 401 || r.status === 429 ? 'clave-incorrecta' as const : 'sin-conexion' as const), () => 'sin-conexion' as const)
            .then((e) => {
              if (cerrado) return
              alEstado(e)
              reloj = window.setTimeout(conectar, e === 'clave-incorrecta' ? 120000 : espera)
              espera = Math.min(espera * 2, 15000)
            })
        }
      }
      conectar()
      return () => { cerrado = true; clearTimeout(reloj); ws?.close() }
    },
  }
}

/** El repositorio que corresponde: el servidor propio si está configurado, si no este teléfono. */
export function crearRepositorio(): Repositorio {
  const c = configServidor()
  return c ? repositorioServidor(c) : repositorioLocal()
}
