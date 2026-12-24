// Fotos con precio (la foto principal de cada disponible en el marco de Tu Primer Carro). Antes las preparaba la pestaña
// «General» al abrirla; desde v0.45 las prepara la app en segundo plano y, con el servidor del negocio, las SUBE
// (PUT /fotos/{placa}/tarjeta) para que Órbita las mande por WhatsApp sin dibujar nada (pedido autorizado por el dueño el
// 2026-12-20). Lo que usan es lo mismo de siempre: las fotos al tamaño justo, guardadas en el teléfono (public/sw.js) y
// pedidas con los turnos y reintentos de FotoServidor; el encuadre del PDF (`recorteFoto`); y cada imagen terminada en el
// almacén de las hojas del PDF con su huella: solo se vuelven a dibujar (y a subir) las que cambiaron.
import { useEffect, useMemo, useRef, useState } from 'react'
import { miles } from '../dominio/formato'
import type { Ajustes, Perfil } from '../dominio/tipos'
import { itemFeria, type Unidad } from './inventario'
import { paraMiPdf, type Fuera } from './miSeleccion'
import type { Foto } from './repositorio'
import { RECUADRO_FOTO, tarjetaVehiculo, type DatosTarjeta } from './tarjeta'
import { guardarImagen, huellaTexto, leerImagenGuardada, respiro } from './pdf'
import { recorteFoto } from './objetos'
import { traerFoto } from './FotoServidor'
import { telefonoLegible } from './marca'
import { configServidor, pedirJson, SIN_RESPUESTA } from '../servicios/servidorPropio'

const ADELANTE = 3 // fotos que se piden mientras se dibuja la anterior

export interface Fuente { u: Unidad; i: number; url: string; foto: string; principal?: string; lado: number; clave: string; datos: Omit<DatosTarjeta, 'foto'> }
export interface FotosConPrecio {
  fuentes: Fuente[]
  listas: Map<string, { blob: Blob; url: string }>
  fallidas: string[] // claves de las que no se pudieron preparar
  reintentar: () => void
}

/** Lado corto que hay que pedir para que el recorte llene el recuadro sin ampliarse (la cuenta de FotoServidor con «medir»). */
function ladoPara(f: Foto, r: { w: number; h: number } | null): number {
  const { ancho: W, alto: H } = RECUADRO_FOTO
  if (!f.ancho || !f.alto) return W
  const c = r ?? (f.ancho / f.alto > W / H ? { w: (f.alto * W) / H / f.ancho, h: 1 } : { w: 1, h: (f.ancho * H) / W / f.alto })
  const ancho = W / c.w, alto = H / c.h
  return Math.min(1560, Math.ceil(f.ancho >= f.alto ? Math.max(alto, (ancho * f.alto) / f.ancho) : Math.max(ancho, (alto * f.ancho) / f.alto)))
}

/** Disponibles con precio (carros y motos), de menor a mayor, con todo lo que va en su foto con precio y su huella. */
function armarFuentes(unidades: Unidad[], fotos: Record<string, Foto[]>, fuera: Fuera, perfil: Perfil, ubicacion: string): Fuente[] {
  // En la imagen el número va normal (como en el PDF): los puntos solo sirven en el texto de Facebook, que oculta los
  // números seguidos; en una foto no los lee (pedido del dueño, 2026-12-20)
  const telefono = telefonoLegible(perfil.telefono)
  return unidades.filter((u) => u.estado === 'disponible' && u.precio > 0).sort((a, b) => a.precio - b.precio).flatMap((u) => {
    const x = paraMiPdf(u.placa, fotos[u.placa] ?? [], fuera)[0]
    if (!x) return []
    const r = recorteFoto(x.encuadre, x.ancho, x.alto, RECUADRO_FOTO.ancho / RECUADRO_FOTO.alto, { pxMinimos: RECUADRO_FOTO.ancho * 0.85 })
    const it = itemFeria(u), km = +String(u.kilometraje).replace(/\D/g, '')
    const datos: Omit<DatosTarjeta, 'foto'> = {
      recorte: r, nombre: `${it.nombre} ${it.motor.replace(/\s+L$/i, 'L')}`.trim(), anio: it.anio,
      detalles: [km > 0 ? `${miles(km)} km` : '', u.transmision].filter(Boolean),
      precio: `$${miles(u.precio)}`, precioAnterior: (u.precioAnterior ?? 0) > u.precio ? `$${miles(u.precioAnterior!)}` : undefined,
      negociable: u.negociable, telefono, ubicacion,
    }
    // La foto por su identificador (no por la dirección: la misma foto llega por la puerta o por Tailscale)
    const clave = huellaTexto(JSON.stringify([x.id, x.sha256 ?? x.huella ?? '', datos]))
    return [{ u, i: 0, url: x.url, foto: x.id, principal: fotos[u.placa]?.[0]?.id, lado: ladoPara(x, r), clave, datos }]
  }).map((x, i) => ({ ...x, i }))
}

type Suyas = Record<string, { huella?: string }>
/** Cómo va el servidor del negocio con el catálogo, las fichas y las fotos con precio (servidor-local/dibujante.py). `solo`: se
 *  encarga él y esta app no dibuja ni sube nada (si los hicieran los dos, se los cambiarían sin parar). */
export interface ServidorDibuja { estado: string; texto: string; solo: boolean; hecho: string | null; hechos?: number; total?: number }
const REINTENTO_MS = 60000 // lo que no llegó (sin señal, servidor reiniciándose) se vuelve a intentar solo
const REVISION_MS = 10 * 60000 // y cada 10 minutos se comprueba que el servidor siga teniendo todas (si perdió alguna, se sube)

/** Las que tiene el servidor del negocio, con su huella. undefined: no hay servidor del negocio; null: no respondió (sin
 *  señal, reiniciándose o anterior al contrato 8): se vuelve a intentar. */
async function delServidor(): Promise<{ suyas: Suyas; servidor?: ServidorDibuja } | null | undefined> {
  const c = configServidor()
  if (!c?.clave) return undefined
  try { const r = await pedirJson<{ tarjetas?: Suyas; servidor?: ServidorDibuja }>(c, '/catalogo/tarjetas', {}, 15000); return { suyas: r.tarjetas ?? {}, servidor: r.servidor } } catch { return null }
}

/** ¿Se encarga el servidor del negocio? undefined: todavía no se sabe; null: no (es anterior, no tiene con qué o no hay servidor). */
export function useServidorDibuja(activo: boolean): ServidorDibuja | null | undefined {
  const [s, setS] = useState<ServidorDibuja | null | undefined>(undefined)
  useEffect(() => {
    if (!activo) return
    let vivo = true, reloj: ReturnType<typeof setTimeout> | undefined
    const mirar = async () => {
      const r = await delServidor()
      if (!vivo) return
      if (r !== null) setS(r?.servidor ?? null) // sin respuesta: se sigue con lo último que se supo
      reloj = setTimeout(() => void mirar(), r === null || (r?.servidor && !r.servidor.solo) ? REINTENTO_MS : REVISION_MS)
    }
    void mirar()
    return () => { vivo = false; clearTimeout(reloj) }
  }, [activo])
  return s
}

/** Le falta al servidor (o tiene otra): solo las dibujadas sobre la foto principal del catálogo (si en este teléfono se
 *  dejó fuera, la del equipo es otra y el servidor la rechazaría). */
const leFalta = (x: Fuente, suyas: Suyas) => x.foto === x.principal && suyas[x.u.placa]?.huella !== x.clave

/** Sube una, con el precio y la foto principal con que se dibujó: el servidor solo acepta la del vehículo tal como está ahora
 *  (una vieja la rechaza con 409 y no se insiste: ya hay otra en camino). false: no llegó por la red, hay que reintentarla. */
async function subirUna(x: Fuente, b: Blob): Promise<boolean> {
  try {
    await pedirJson(configServidor()!, `/fotos/${x.u.placa}/tarjeta`, { method: 'PUT', body: b, headers: { 'Content-Type': 'image/jpeg', 'X-Huella': x.clave, 'X-Precio': String(Math.round(x.u.precio)), 'X-Foto': x.foto } }, 60000)
  } catch (e) { return !!(e as { datos?: unknown }).datos } // sin respuesta: se reintenta
  return true
}
/** Sube las que le faltan. Devuelve cuántas no llegaron por la red, para reintentarlas. */
async function subirFaltantes(fuentes: Fuente[], listas: Map<string, { blob: Blob }>, suyas: Suyas, vivo: () => boolean): Promise<number> {
  if (!configServidor()?.clave) return 0
  let sinLlegar = 0
  for (const x of fuentes) {
    const l = listas.get(x.clave)
    if (!vivo() || !l || !leFalta(x, suyas)) continue
    if (!(await subirUna(x, l.blob))) sinLlegar++
    await respiro()
  }
  return sinLlegar
}

/** Para la página que abre el propio servidor (ParaOrbita.tsx): cuáles le faltan… */
export async function fotosQueFaltan(unidades: Unidad[], fotos: Record<string, Foto[]>, perfil: Perfil, ubicacion: string): Promise<Fuente[]> {
  const r = await delServidor()
  if (!r) throw new Error(SIN_RESPUESTA)
  return armarFuentes(unidades, fotos, {}, perfil, ubicacion).filter((x) => leFalta(x, r.suyas))
}
/** …y dibujar y subir una. Lanza un error si no se pudo. */
export async function ponerFoto(x: Fuente): Promise<void> {
  const b = (await leerImagenGuardada(x.clave)) ?? await tarjetaVehiculo({ ...x.datos, foto: await traerFoto(x.url, x.lado) })
  void guardarImagen(x.clave, b)
  if (!(await subirUna(x, b))) throw new Error(SIN_RESPUESTA)
}

/** Un rato libre del teléfono (en segundo plano no se le quita tiempo a lo que se está usando). */
const ratoLibre = () => new Promise<void>((r) => (typeof requestIdleCallback === 'function' ? requestIdleCallback(() => r(), { timeout: 3000 }) : setTimeout(r, 200)))

/** Prepara (y sube) las fotos con precio. `modo`: «vista» (pestaña General) prepara todas para mostrarlas; «fondo» solo
 *  dibuja y sube las que le faltan al servidor, en ratos libres (si ya las tiene todas no hace nada); «nada» espera. Si el
 *  servidor se encarga solo, no se le sube ninguna. */
export function useFotosConPrecio(unidades: Unidad[], fotos: Record<string, Foto[]>, fuera: Fuera, perfil: Perfil | null, ajustes: Ajustes, modo: 'vista' | 'fondo' | 'nada'): FotosConPrecio {
  const fuentes = useMemo(() => (perfil ? armarFuentes(unidades, fotos, fuera, perfil, ajustes.ubicacion) : []), [unidades, fotos, fuera, perfil, ajustes.ubicacion])
  const firma = fuentes.map((x) => x.clave).join()
  const guardadas = useRef(new Map<string, { blob: Blob; url: string }>()) // para el trabajo de fondo y para soltarlas al salir
  const [listas, setListas] = useState(() => new Map<string, { blob: Blob; url: string }>())
  const [fallidas, setFallidas] = useState<string[]>([])
  const [otraVez, setOtraVez] = useState(0)
  useEffect(() => () => { guardadas.current.forEach((x) => URL.revokeObjectURL(x.url)); guardadas.current.clear() }, [])
  useEffect(() => {
    if (modo === 'nada') return
    let vivo = true, reintento: ReturnType<typeof setTimeout> | undefined
    const fondo = modo === 'fondo'
    const fallas: string[] = []
    if (!fondo) setFallidas([])
    const poner = (clave: string, blob: Blob) => {
      const x = { blob, url: URL.createObjectURL(blob) }
      guardadas.current.set(clave, x)
      setListas((m) => new Map(m).set(clave, x))
    }
    const otraVuelta = (ms: number) => { if (vivo) reintento = setTimeout(() => setOtraVez((x) => x + 1), ms) }
    void (async () => {
      // 0) En segundo plano, solo las que le faltan al servidor
      let r = fondo ? await delServidor() : null
      if (fondo && r === null) return otraVuelta(REINTENTO_MS)
      if (fondo && !r) return
      if (fondo && r?.servidor?.solo) return otraVuelta(REVISION_MS)
      const lista = r ? fuentes.filter((x) => leFalta(x, r!.suyas)) : fuentes
      // 1) Las que ya se armaron antes (otro día, otra vez que se abrió la app): al instante
      const faltan: Fuente[] = []
      for (const x of lista) {
        if (!vivo) return
        if (guardadas.current.has(x.clave)) continue
        const b = await leerImagenGuardada(x.clave)
        if (b) poner(x.clave, b); else faltan.push(x)
      }
      // 2) Las demás, de una en una, pidiendo las fotos siguientes mientras se dibuja
      const pedidas = new Map<number, Promise<Blob>>()
      const foto = (k: number) => {
        if (!pedidas.has(k)) { const p = traerFoto(faltan[k].url, faltan[k].lado); p.catch(() => undefined); pedidas.set(k, p) }
        return pedidas.get(k)!
      }
      for (let k = 0; k < faltan.length; k++) {
        if (!vivo) return
        if (fondo) await ratoLibre()
        for (let j = k + 1; j <= Math.min(k + ADELANTE, faltan.length - 1); j++) void foto(j)
        const x = faltan[k]
        try {
          const b = await tarjetaVehiculo({ ...x.datos, foto: await foto(k) })
          if (!vivo) return
          poner(x.clave, b)
          void guardarImagen(x.clave, b)
        } catch { fallas.push(x.clave); if (!fondo) setFallidas([...fallas]) }
        pedidas.delete(k)
        await respiro()
      }
      // 3) Al servidor del negocio, las que le falten; lo que no llegó (o no se pudo dibujar) se reintenta solo
      r = r ?? (await delServidor())
      if (r === undefined || !vivo) return
      const sinLlegar = r && !r.servidor?.solo ? await subirFaltantes(lista, guardadas.current, r.suyas, () => vivo) : 0
      otraVuelta(!r || sinLlegar || (fondo && fallas.length) ? REINTENTO_MS : REVISION_MS)
    })()
    return () => { vivo = false; clearTimeout(reintento) }
  }, [firma, otraVez, modo]) // eslint-disable-line react-hooks/exhaustive-deps
  return { fuentes, listas, fallidas, reintentar: () => setOtraVez((x) => x + 1) }
}
