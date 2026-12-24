// Catálogo en PDF para Órbita (v0.47, pedido del dueño 2026-12-21). Esta página se abre sola, oculta, desde la app
// (`catalogo/?orbita=1` en un marco invisible): dibuja con las MISMAS hojas del catálogo el PDF general (lo que se ve al
// abrirlo: carros disponibles, sin la hoja de fotos) y la ficha de cada vehículo, y sube al servidor del negocio los que le
// falten o hayan cambiado. Órbita los manda por WhatsApp tal cual: nunca dibuja un PDF propio.
// Solo se dibuja lo que cambió (la huella junta los datos, las fotos, el contacto, las ventajas, la fecha y la versión), de
// uno en uno y en ratos libres. Lo que no llega se reintenta en la siguiente vuelta.
//
// Desde la v0.53 la abre el PROPIO SERVIDOR del negocio, sin ventana, cuando cambia algo que se ve (`#turno=…`,
// servidor-local/dibujante.py): hace una sola vuelta, también con las fotos con precio, y avisa que terminó. La app abierta
// solo la usa si el servidor no puede (App.tsx).
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { almacen } from '../servicios/almacen'
import { configServidor, guardarServidor, pedirJson, servidorDeEstaPagina } from '../servicios/servidorPropio'
import { fechaLarga } from '../dominio/formato'
import { completarConHistorial, delGeneral, firmaDe, ordenar, paginasIndice, soloLoQueSeVe, type Unidad } from './inventario'
import { HojaIndice, HojaVehiculo, Portada, type Comun } from './Hojas'
import { contacto as leerContacto, usarDatosPdf, ventajasActivas } from './marca'
import { fotosQueFaltan, ponerFoto } from './fotosConPrecio'
import { generarPdf, huellaTexto, respiro } from './pdf'
import { paraMiPdf } from './miSeleccion'
import { crearRepositorio, type Foto } from './repositorio'

const VUELTA_MS = 10 * 60000 // cada cuánto se comprueba que el servidor tenga todo al día
const REINTENTO_MS = 60000
const MIRAR_MS = 30000 // cada cuánto se mira, liviano, si cambió algo del inventario: así no queda un PDF viejo 10 minutos

interface Suyos { general: { huella?: string } | null; fichas: Record<string, { huella?: string }> }
/** Un PDF por hacer: el general (varias hojas) o la ficha de un vehículo (una hoja). */
interface Trabajo { clave: string; ruta: string; firma: string; huella: string; unidades: Unidad[]; fotos: Record<string, Foto[]>; numero: number; falta: boolean }
/** Lo que se le cuenta a la app que abrió este marco: cuántos le faltan de verdad al servidor (los que solo se ponen al día
 *  no cuentan) y, si el último intento no llegó, por qué. */
export interface AvancePdf { tipo: 'ap-pdf-orbita'; faltan: number; total: number; general: boolean; fallo: string }

function trabajos(crudas: Unidad[], fotos: Record<string, Foto[]>, comun: Comun, suyos: Suyos): { lista: Trabajo[]; total: number } {
  const historial = almacen.historial()
  const completas = crudas.map((u) => completarConHistorial(u, historial))
  const general = delGeneral(completas)
  const usadas = (lista: Unidad[]) => Object.fromEntries(lista.map((u) => [u.placa, paraMiPdf(u.placa, fotos[u.placa] ?? [])]))
  const huella = (clave: string, lista: Unidad[], f: Record<string, Foto[]>) =>
    huellaTexto(JSON.stringify([clave, lista, Object.values(f).map((x) => x.slice(0, 1).map((y) => [y.id, y.encuadre ?? null])), comun], soloLoQueSeVe))
  const lista: Trabajo[] = []
  if (general.length) {
    const f = usadas(general)
    const h = huella('general', general, f)
    if (suyos.general?.huella !== h) lista.push({ clave: 'general', ruta: '/catalogo/pdf', firma: firmaDe(general), huella: h, unidades: general, fotos: f, numero: 0, falta: !suyos.general })
  }
  // La ficha de cada carro o moto que no se vendió, también la de un reservado: Órbita la usa cuando preguntan por ese vehículo
  const vendibles = ordenar(completas.filter((u) => u.estado !== 'vendido'), 'precio')
  for (const u of vendibles) {
    const f = usadas([u])
    const h = huella(u.placa, [u], f)
    const cruda = crudas.find((x) => x.placa === u.placa)!
    const numero = general.findIndex((x) => x.placa === u.placa)
    if (suyos.fichas[u.placa]?.huella !== h) lista.push({ clave: u.placa, ruta: `/fotos/${u.placa}/ficha`, firma: firmaDe([cruda]), huella: h, unidades: [u], fotos: f, numero: numero >= 0 ? numero + 1 : 1, falta: !suyos.fichas[u.placa] })
  }
  // Primero los que el servidor no tiene; después los que solo se ponen al día
  return { lista: [...lista.filter((t) => t.falta), ...lista.filter((t) => !t.falta)], total: vendibles.length + (general.length ? 1 : 0) }
}

/** Las hojas del trabajo, dibujadas a tamaño real: las mismas que arma el catálogo para un cliente, sin la hoja de fotos. */
function Hojas({ t, comun }: { t: Trabajo; comun: Comun }) {
  if (t.clave !== 'general') {
    const u = t.unidades[0]
    return <HojaVehiculo u={u} foto={t.fotos[u.placa]?.[0]} numero={t.numero} n={1} total={1} comun={comun} masFotos={0} />
  }
  const indices = paginasIndice(t.unidades.length)
  const total = indices.length + t.unidades.length
  return (
    <>
      {indices.map((idx, i) => (i === 0
        ? <Portada key="p" unidades={t.unidades} indice={idx} para="" comun={comun} total={total} />
        : <HojaIndice key={`i${i}`} unidades={t.unidades} indice={idx} n={i + 1} total={total} comun={comun} />))}
      {t.unidades.map((u, k) => (
        <HojaVehiculo key={u.placa} u={u} foto={t.fotos[u.placa]?.[0]} numero={k + 1} n={indices.length + k + 1} total={total} comun={comun} masFotos={0} />
      ))}
    </>
  )
}

const enviar = (cuerpo: unknown): RequestInit => ({ method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) })

/** `#turno=…`: esta página la abrió el servidor. Cambia el código, una vez, por la clave con que sube y los datos del negocio, y los
 *  deja donde la app los lee siempre: así dibuja lo mismo que el teléfono del dueño. null: la abrió la app. */
export async function tomarTurno(): Promise<string | null> {
  const codigo = /(?:^#|&)turno=([\w-]+)/.exec(location.hash)?.[1], url = servidorDeEstaPagina()
  if (!codigo || !url) return null
  history.replaceState(null, '', location.pathname + location.search)
  const r = await pedirJson<{ clave: string; negocio: Parameters<typeof usarDatosPdf>[0] | null }>({ url, clave: '' }, '/catalogo/dibujante/turno', enviar({ turno: codigo }), 30000)
  guardarServidor({ url, clave: r.clave })
  usarDatosPdf(r.negocio ?? {})
  return codigo
}

export function ParaOrbita({ turno }: { turno: string | null }) {
  const [actual, setActual] = useState<{ t: Trabajo; comun: Comun; listo: (fallo: string) => void } | null>(null)
  const caja = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const c = configServidor()
    if (!c?.clave) return
    let vivo = true, reloj: ReturnType<typeof setTimeout> | undefined, mira: ReturnType<typeof setInterval> | undefined
    let ocupado = false, visto = -1 // el último «hasta» del servidor con el que se hizo una vuelta
    const marca = async () => (await pedirJson<{ hasta: number }>(c, '/catalogo/cambios?desde=2147483647', {}, 15000)).hasta
    const dibujar = (t: Trabajo, comun: Comun) => new Promise<string>((listo) => setActual({ t, comun, listo }))
    const vuelta = async () => {
      if (ocupado) return
      ocupado = true
      clearTimeout(reloj)
      let espera = VUELTA_MS
      try {
        visto = await marca().catch(() => visto)
        const [datos, suyos] = await Promise.all([crearRepositorio().cargar(), pedirJson<Suyos>(c, '/catalogo/pdfs', {}, 30000)])
        const comun: Comun = { contacto: leerContacto(), fecha: fechaLarga(), ventajas: ventajasActivas() }
        const { lista, total } = trabajos(datos.unidades, datos.fotos, comun, suyos)
        const faltan = new Set(lista.filter((t) => t.falta).map((t) => t.clave))
        let ultimoFallo = ''
        const avisar = () => {
          const m: AvancePdf = { tipo: 'ap-pdf-orbita', faltan: faltan.size, total, general: faltan.has('general'), fallo: ultimoFallo }
          if (window.parent !== window) window.parent.postMessage(m, location.origin)
        }
        avisar()
        for (const t of lista) {
          if (!vivo) return
          const fallo = await dibujar(t, comun)
          if (fallo) { espera = REINTENTO_MS; if (t.falta) ultimoFallo = fallo } else faltan.delete(t.clave)
          avisar()
          await respiro()
        }
      } catch { espera = REINTENTO_MS }
      setActual(null)
      ocupado = false
      if (vivo) reloj = setTimeout(() => void vuelta(), espera)
    }
    /** La única vuelta de la página que abrió el servidor: el general, las fichas y las fotos con precio, contando cómo va. */
    const porElServidor = async (codigo: string) => {
      const fallos: string[] = []
      let hechos = 0, total = 0
      const contar = (fin = false) => pedirJson(c, '/catalogo/dibujante/avance', enviar({ turno: codigo, hechos, total, fallos, fin }), 15000).catch(() => undefined)
      try {
        const [datos, suyos] = await Promise.all([crearRepositorio().cargar(), pedirJson<Suyos>(c, '/catalogo/pdfs', {}, 30000)])
        const comun: Comun = { contacto: leerContacto(), fecha: fechaLarga(), ventajas: ventajasActivas() }
        const { lista } = trabajos(datos.unidades, datos.fotos, comun, suyos)
        const fotos = await fotosQueFaltan(datos.unidades, datos.fotos, almacen.perfil()!, almacen.ajustes().ubicacion)
        total = lista.length + fotos.length
        await contar()
        for (const t of lista) {
          const fallo = await dibujar(t, comun)
          if (fallo) fallos.push(fallo); else hechos++
          await contar()
        }
        setActual(null)
        for (const x of fotos) {
          try { await ponerFoto(x); hechos++ } catch (e) { fallos.push(e instanceof Error ? e.message : 'No se pudo dibujar una foto con precio') }
          await contar()
        }
      } catch (e) { fallos.push(e instanceof Error ? e.message : 'No se pudo leer el catálogo') }
      await new Promise((r) => setTimeout(r, 1000)) // que lo dibujado termine de guardarse: la vuelta siguiente no lo repite
      for (let i = 0; i < 5 && !(await contar(true)); i++) await new Promise((r) => setTimeout(r, 2000))
    }
    if (turno) { void porElServidor(turno); return () => { vivo = false } }
    // Un solo marco a la vez aunque la app esté abierta en dos pestañas
    const correr = () => (navigator.locks
      ? navigator.locks.request('ap-pdf-orbita', { ifAvailable: true }, async (l) => { if (l) await vuelta() })
      : vuelta())
    void correr()
    // Un precio, un estado o la foto principal cambió (aquí o en otro teléfono): se rehace enseguida lo que cambió
    mira = setInterval(() => {
      if (ocupado || document.hidden) return
      void marca().then((h) => { if (vivo && visto >= 0 && h !== visto) void correr() }).catch(() => {})
    }, MIRAR_MS)
    return () => { vivo = false; clearTimeout(reloj); clearInterval(mira) }
  }, [turno])

  // Con las hojas en la página: se espera a las letras y a las fotos, se arma el PDF y se sube
  useLayoutEffect(() => {
    if (!actual) return
    let vivo = true
    const { t, listo } = actual
    void (async () => {
      const c = configServidor()
      try {
        await document.fonts?.ready
        await new Promise((r) => setTimeout(r, 300)) // fuera de la pantalla el navegador puede frenar requestAnimationFrame
        const hojas = [...(caja.current?.querySelectorAll<HTMLElement>('.hoja') ?? [])]
        if (!vivo || !c || !hojas.length) return listo('No se pudo dibujar')
        const { pdf, sinCargar } = await generarPdf(hojas, t.clave === 'general' ? 'Catalogo general' : `Ficha ${t.clave}`)
        if (!vivo) return listo('No se pudo dibujar')
        if (sinCargar) return listo('Alguna foto no cargó') // con recuadros grises no se sube: se repite en la siguiente vuelta
        await pedirJson(c, t.ruta, { method: 'PUT', body: pdf, headers: { 'Content-Type': 'application/pdf', 'X-Huella': t.huella, 'X-Firma': t.firma } }, 300000)
        listo('')
      } catch (e) {
        // 409: el inventario cambió mientras se dibujaba; la próxima vuelta lo hace con los datos nuevos
        listo((e as { datos?: { vieja?: boolean } }).datos?.vieja ? '' : e instanceof Error ? e.message : 'No se pudo subir')
      }
    })()
    return () => { vivo = false }
  }, [actual])

  return (
    <div ref={caja} aria-hidden="true">
      {actual && <Hojas t={actual.t} comun={actual.comun} />}
    </div>
  )
}
