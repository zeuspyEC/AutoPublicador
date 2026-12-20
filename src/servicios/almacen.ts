// Datos guardados en este navegador (localStorage): perfil del vendedor, ajustes, borrador e historial.
// No hay servidor: nada sale del teléfono o computador del vendedor (salvo las consultas de investigación).
import type { Investigacion } from './investigador'
import type { Seleccion } from '../dominio/retoques'
import { esPerfil, esPlacaConsultada, esPublicacion, unirRespaldo, type Respaldo } from '../dominio/respaldo'
import { hablaDePagos, BENEFICIOS_PREDETERMINADOS, UBICACION_PREDETERMINADA, type Ajustes, type Origenes, type Perfil, type Vehiculo } from '../dominio/tipos'
import { MODOS_NEGRITA, type ModoNegrita } from '../dominio/formato'
import { useState } from 'react'

export interface Publicacion {
  id: string
  fecha: string
  texto: string
  vehiculo: Vehiculo
  origenes: Origenes
  titulo: string
  descripcion: string
  seleccion?: Seleccion // plantillas elegidas y retoques: con esto el texto se mantiene al día
  placa?: string // si se creó desde una placa (consulta individual o «Varias placas»)
  estado?: EstadoVenta // sin estado = disponible
}

export type EstadoVenta = 'disponible' | 'reservado' | 'vendido'

/** Placa consultada en el SRI: se guarda para reutilizarla sin volver a consultar. */
export interface PlacaConsultada {
  placa: string
  fecha: string
  resumen: string // «Chevrolet Aveo Family 2015 · Plateado»
  resultado: Investigacion
  sinRespuesta?: string // motivo: el SRI no devolvió datos (placa mal digitada, inexistente o sin conexión)
}

export interface Borrador { texto: string; vehiculo: Vehiculo; origenes: Origenes; id?: string; placa?: string; seleccion?: Seleccion }

const CLAVES = { perfil: 'ap.perfil', ajustes: 'ap.ajustes', historial: 'ap.historial', borrador: 'ap.borrador', placas: 'ap.placas' }

/** ¿Tiene la misma forma que el valor por defecto? (null = se espera un objeto) */
const mismaForma = (x: unknown, defecto: unknown) =>
  defecto === null ? !!x && typeof x === 'object' && !Array.isArray(x) : typeof x === typeof defecto && x !== null && Array.isArray(x) === Array.isArray(defecto)
/** Lee un dato JSON guardado en este teléfono (o el valor por defecto si no hay, está dañado o no hay almacenamiento). Dañado
 *  es también «un JSON correcto que no es lo esperado» (un número donde va una lista): antes dejaba la app en blanco (RC-34). */
export function leerJson<T>(clave: string, defecto: T): T {
  try {
    const s = localStorage.getItem(clave), x: unknown = s ? JSON.parse(s) : null
    if (!mismaForma(x, defecto)) return defecto
    return (Array.isArray(x) ? x.filter((e) => e !== null) : x) as T
  } catch { return defecto }
}
/** Texto tal cual (marcas sencillas: pestaña abierta, sí/no). */
export function leerTexto(clave: string): string | null {
  try { return localStorage.getItem(clave) } catch { return null }
}
export function guardarTexto(clave: string, valor: string) {
  try { localStorage.setItem(clave, valor) } catch { avisarSinEspacio() }
}
const leer = <T,>(clave: string): T | null => leerJson<T | null>(clave, null)
/** Lo dispara guardarPlaca: la placa también va al historial del equipo (servicios/placasEquipo.ts escucha). */
export const PLACA_CONSULTADA = 'ap-placa-consultada'
/** Evento que avisa que algo NO se pudo guardar en el teléfono (sin espacio o modo privado): las páginas lo muestran. */
export const SIN_ESPACIO = 'ap-sin-espacio'
let ultimoAviso = 0
export function avisarSinEspacio() {
  if (Date.now() - ultimoAviso < 30000) return // un aviso cada 30 s, no uno por cada escritura
  ultimoAviso = Date.now()
  try { window.dispatchEvent(new Event(SIN_ESPACIO)) } catch { /* sin ventana (pruebas) */ }
}
/** Guarda un dato JSON en este teléfono (null lo borra). Si no cabe, avisa a la página (SIN_ESPACIO). */
export function guardarJson(clave: string, valor: unknown) {
  try { if (valor === null) localStorage.removeItem(clave); else localStorage.setItem(clave, JSON.stringify(valor)) } catch { avisarSinEspacio() }
}
const escribir = guardarJson

/** Si quedó guardada una clave de Gemini de versiones viejas, no viaja en los respaldos (se pegan en chats o archivos). */
const sinClave = (a: Ajustes | null) => { if (!a) return null; const { claveGemini: _vieja, ...resto } = a as Ajustes & { claveGemini?: string }; return resto as Ajustes }

export const almacen = {
  perfil: () => { const p = leer<Perfil>(CLAVES.perfil); return esPerfil(p) ? p : null },
  guardarPerfil: (p: Perfil) => escribir(CLAVES.perfil, p),

  ajustes: (): Ajustes => {
    const a = leer<Partial<Ajustes>>(CLAVES.ajustes) ?? {}
    const lista = <T,>(x: T[] | undefined, defecto: T[]): T[] => (Array.isArray(x) ? x : defecto)
    return { beneficios: lista(a.beneficios, BENEFICIOS_PREDETERMINADOS).filter((b) => typeof b?.texto === 'string' && !hablaDePagos(b.texto)), ubicacion: a.ubicacion || UBICACION_PREDETERMINADA, servidorPlacas: a.servidorPlacas ?? '', etiquetas: lista(a.etiquetas, []), tema: a.tema ?? 'sistema', letra: a.letra ?? 'normal', respuestas: lista(a.respuestas, []) }
  },
  guardarAjustes: (a: Ajustes) => escribir(CLAVES.ajustes, a),

  historial: () => leerJson<Publicacion[]>(CLAVES.historial, []).filter(esPublicacion),
  guardarEnHistorial: (p: Publicacion) => {
    const h = almacen.historial().filter((x) => x.id !== p.id)
    escribir(CLAVES.historial, [p, ...h].slice(0, 200))
  },
  /** Actualiza una publicación ya guardada sin cambiar su lugar en la lista. */
  actualizarEnHistorial: (p: Publicacion) => escribir(CLAVES.historial, almacen.historial().map((x) => (x.id === p.id ? { ...p, fecha: x.fecha, estado: x.estado } : x))),
  /** Vuelve a dejar el historial tal como estaba (para «Deshacer»). */
  reponerHistorial: (lista: Publicacion[]) => escribir(CLAVES.historial, lista),
  reponerPlacas: (lista: PlacaConsultada[]) => escribir(CLAVES.placas, lista),
  cambiarEstado: (id: string, estado: EstadoVenta) => escribir(CLAVES.historial, almacen.historial().map((x) => (x.id === id ? { ...x, estado } : x))),
  borrarDeHistorial: (id: string) => escribir(CLAVES.historial, almacen.historial().filter((x) => x.id !== id)),

  placas: () => leerJson<PlacaConsultada[]>(CLAVES.placas, []).filter(esPlacaConsultada),
  guardarPlaca: (p: PlacaConsultada) => {
    escribir(CLAVES.placas, [p, ...almacen.placas().filter((x) => x.placa !== p.placa)].slice(0, 300))
    // También al historial del equipo en el servidor (si hay uno configurado)
    try { window.dispatchEvent(new CustomEvent(PLACA_CONSULTADA, { detail: { placa: p.placa, vehiculo: p.resumen } })) } catch { /* sin ventana */ }
  },
  /** Placa sin respuesta: se recuerda vacía, sin pisar nunca los datos que ya se hubieran obtenido. */
  guardarPlacaSinRespuesta: (placa: string, motivo: string) => {
    if (almacen.placas().some((x) => x.placa === placa && !x.sinRespuesta)) return
    almacen.guardarPlaca({ placa, fecha: new Date().toISOString(), resumen: '', sinRespuesta: motivo, resultado: { resumen: '', hallazgos: [], avisos: [], fuentes: [] } })
  },
  borrarPlaca: (placa: string) => escribir(CLAVES.placas, almacen.placas().filter((x) => x.placa !== placa)),

  borrador: () => leer<Borrador>(CLAVES.borrador),
  guardarBorrador: (b: Borrador) => escribir(CLAVES.borrador, b),

  /** Copia de seguridad de todo lo guardado (para pasar los datos a otro teléfono, navegador o a la app instalada). */
  respaldo: (): Respaldo => ({ app: 'AutoPublicador', version: 1, fecha: new Date().toISOString(), perfil: almacen.perfil(), ajustes: sinClave(leer<Ajustes>(CLAVES.ajustes)), historial: almacen.historial(), placas: almacen.placas() }),
  /** Restaura un respaldo sin perder lo que ya hay: se suman las publicaciones y placas que falten. */
  restaurar: (r: Respaldo) => {
    const u = unirRespaldo(r, { perfil: almacen.perfil(), ajustes: leer<Ajustes>(CLAVES.ajustes), historial: almacen.historial(), placas: almacen.placas() })
    if (u.perfil) escribir(CLAVES.perfil, u.perfil)
    if (u.ajustes) escribir(CLAVES.ajustes, u.ajustes)
    escribir(CLAVES.historial, u.historial)
    escribir(CLAVES.placas, u.placas)
    return u
  },

  borrarTodo: () => Object.values(CLAVES).forEach((c) => { try { localStorage.removeItem(c) } catch { /* nada */ } }),
}

/** Copia al portapapeles (con alternativa para navegadores que no permiten la API moderna). */
/** Cómo se copian títulos y descripciones (se recuerda en este teléfono; lo usan la publicación y el historial). */
export function leerModoNegrita(): ModoNegrita {
  const m = leerTexto('ap.negritas')
  return MODOS_NEGRITA.some((x) => x.id === m) ? (m as ModoNegrita) : 'destacado'
}

/** El modo de negritas elegido y cómo cambiarlo (se guarda al instante): lo comparten la publicación y la feria. */
export function useModoNegrita(): [ModoNegrita, (m: ModoNegrita) => void] {
  const [modo, setModo] = useState<ModoNegrita>(leerModoNegrita)
  return [modo, (m) => { setModo(m); guardarTexto('ap.negritas', m) }]
}

export async function copiar(texto: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(texto); return true } catch {
    const t = document.createElement('textarea')
    t.value = texto; t.style.position = 'fixed'; t.style.opacity = '0'
    document.body.appendChild(t); t.select()
    const ok = document.execCommand('copy')
    t.remove()
    return ok
  }
}
