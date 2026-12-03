// Bitácora de uso: lo que se hace en las apps (abrirlas, generar una publicación o un PDF, copiar el texto…) llega al servidor
// del negocio para la auditoría y los indicadores (servidor-local/datos.py → POST /catalogo/uso). Primero queda en el
// teléfono: sin señal no se pierde, y un reintento no duplica nada (cada evento lleva su identificador). Sin datos personales.
import { guardarJson, leerJson } from './almacen'
import { configServidor, pedirJson } from './servidorPropio'

export type AppUso = 'autopublicador' | 'placas' | 'catalogo'
export type TipoUso = 'apertura' | 'publicacion-generada' | 'texto-copiado' | 'pdf-generado' | 'lista-compartida'
export interface EventoUso {
  id: string; tipo: TipoUso; app: AppUso; version: string; momento: string
  placa?: string; valor?: number; detalle?: Record<string, string | number | boolean>
}

export const COLA_USO = 'ap.uso.cola'
const MAX_PENDIENTES = 300 // si pasa mucho tiempo sin servidor, se conservan los más recientes
const LOTE = 100
let enviando = false
let reloj: ReturnType<typeof setTimeout> | undefined

const nuevoId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
const versionApp = () => (typeof __VERSION__ === 'string' ? __VERSION__ : '')

export const usoPendiente = (): EventoUso[] => leerJson<EventoUso[]>(COLA_USO, [])

/** Anota un hecho de uso y lo manda en unos segundos (junta varios en un solo pedido). */
export function anotarUso(app: AppUso, tipo: TipoUso, extra: Pick<EventoUso, 'placa' | 'valor' | 'detalle'> = {}) {
  const e: EventoUso = { id: nuevoId(), tipo, app, version: versionApp(), momento: new Date().toISOString(), ...extra }
  guardarJson(COLA_USO, [...usoPendiente(), e].slice(-MAX_PENDIENTES))
  clearTimeout(reloj)
  reloj = setTimeout(() => void enviarUso(), 3000)
}

/** Manda lo pendiente en lotes. Sin servidor del negocio, sin señal o con un servidor antiguo queda guardado para después. */
export async function enviarUso(): Promise<number> {
  const c = configServidor()
  if (!c || enviando || (typeof navigator !== 'undefined' && navigator.onLine === false)) return 0
  enviando = true
  let enviados = 0
  try {
    for (;;) {
      const lote = usoPendiente().slice(0, LOTE)
      if (!lote.length) break
      await pedirJson(c, '/catalogo/uso', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ eventos: lote }) })
      const listos = new Set(lote.map((e) => e.id))
      guardarJson(COLA_USO, usoPendiente().filter((e) => !listos.has(e.id)))
      enviados += lote.length
    }
  } catch { /* se reintenta al volver la señal o al abrir la app */ } finally { enviando = false }
  return enviados
}

/** Al abrir una app: una «apertura» por sesión, y envío de lo pendiente ahora y cada vez que vuelve la señal. */
export function iniciarUso(app: AppUso) {
  const clave = `ap.uso.abierta.${app}`
  let nueva = true
  try { nueva = !sessionStorage.getItem(clave); sessionStorage.setItem(clave, '1') } catch { /* sin almacenamiento de sesión */ }
  if (nueva) anotarUso(app, 'apertura')
  window.addEventListener('online', () => void enviarUso())
  void enviarUso()
}
