// Foto del servidor del negocio, pedida con cuidado. Medido el 2026-12-05 con el catálogo real (302 fotos) por la puerta:
//  · La vista previa pedía ~290 fotos A LA VEZ. El túnel rápido de Cloudflare admite unas 200 en curso: el resto se
//    rechazaba y quedaba rota. Aquí se piden de a FOTOS_A_LA_VEZ, en el orden de la página (las hojas se completan de la
//    portada hacia el final, que es el orden en que se dibujan para el PDF).
//  · Se pide el tamaño que se muestra (`?lado=`), no la foto de 1600 px; con encuadre, el vehículo entero y centrado.
//  · Si no llega (servidor reiniciándose, señal mala) se vuelve a pedir sola: a los 2, 4 y 8 s, y otra vez cuando vuelve
//    la conexión. Un pedido colgado suelta su turno a los 20 s (si no, 8 colgados frenaban todas las fotos).
//  · Mientras la foto no llegó (o espera un reintento), la <img> lleva data-espera: el PDF la espera en vez de dibujar un
//    recuadro gris.
// Revisado en la auditoría del 2026-12-05 (revisores independientes de React y de fallas silenciosas).
import { useEffect, useRef, useState } from 'react'
import { estiloRecorte, fotoAlTamano, recorteFoto, type Encuadre } from './objetos'

const FOTOS_A_LA_VEZ = 8
const TURNO_MAXIMO_MS = 20000
const REINTENTOS = 3
let enCurso = 0
const esperando: (() => void)[] = []
function pedirTurno(): Promise<void> {
  if (enCurso < FOTOS_A_LA_VEZ) { enCurso++; return Promise.resolve() }
  return new Promise((ok) => esperando.push(() => { enCurso++; ok() }))
}
function soltarTurno() {
  enCurso = Math.max(0, enCurso - 1)
  esperando.shift()?.()
}

/**
 * `lado`: lado corto que se pide al servidor, en px. `'medir'`: el doble del lado mayor del recuadro donde va (las hojas del
 * PDF se dibujan al doble: así son los mismos píxeles y al hacer zoom no hay diferencia).
 * `encuadre` (con `ancho` y `alto` de la foto original): el vehículo queda entero y centrado en el recuadro (objetos.ts:
 * recorteFoto). El recuadro debe tener position relative y overflow hidden. Se pide al servidor la resolución que
 * necesita ese acercamiento, para que no se pixele.
 */
export function FotoServidor({ src, alt, lado, escala = 2, perezosa = false, encuadre, ancho, alto, alFallar }: {
  src: string; alt: string; lado: number | 'medir'; escala?: number; perezosa?: boolean; encuadre?: Encuadre | null; ancho?: number; alto?: number; alFallar?: () => void
}) {
  const ref = useRef<HTMLImageElement>(null)
  const [caja, setCaja] = useState<{ w: number; h: number } | null>(null)
  const [intento, setIntento] = useState(0)
  const [estado, setEstado] = useState<'cargando' | 'lista' | 'reintentando' | 'fallo'>('cargando')
  const [turnoDe, setTurnoDe] = useState('') // dirección para la que se tiene turno (así no se pide sin turno al cambiar)
  const turno = useRef(false)
  const reloj = useRef(0)
  const reintento = useRef(0)

  // Tamaño INTERIOR del recuadro (sin bordes), sin la escala de la vista previa; se vuelve a medir si cambia (otra
  // distribución de la hoja de fotos, un panel que estaba oculto…)
  useEffect(() => {
    const c = ref.current?.parentElement
    if (!c) return
    const medir = () => {
      const w = c.clientWidth, h = c.clientHeight
      if (w > 0 && h > 0) setCaja((x) => (x && x.w === w && x.h === h ? x : { w, h }))
    }
    medir()
    const o = new ResizeObserver(medir)
    o.observe(c)
    return () => o.disconnect()
  }, [])

  // Recorte con el vehículo centrado; no más chico que 85 % de los píxeles que se dibujan (no se amplía de más)
  const recorte = caja ? recorteFoto(encuadre, ancho, alto, caja.w / caja.h, { pxMinimos: caja.w * escala * 0.85 }) : null
  const medido = ((): number => {
    if (lado !== 'medir') return encuadre && !caja ? 0 : recorte ? Math.min(1560, lado / Math.min(recorte.w, recorte.h)) : lado
    if (!caja) return 0
    if (!recorte || !ancho || !alto) return Math.max(caja.w, caja.h) * escala
    const anchoNecesario = (caja.w * escala) / recorte.w, altoNecesario = (caja.h * escala) / recorte.h
    return ancho >= alto ? Math.max(altoNecesario, (anchoNecesario * alto) / ancho) : Math.max(anchoNecesario, (altoNecesario * ancho) / alto)
  })()

  // Esperan turno solo las fotos del servidor que se piden enseguida. Las del teléfono (blob:) no viajan por internet, y
  // las perezosas (miniaturas) se piden recién al verse: retendrían un turno sin usarlo y frenarían las de las hojas.
  const delServidor = fotoAlTamano(src, 1) !== src
  const conCola = delServidor && !perezosa
  const base = !delServidor ? src : medido ? fotoAlTamano(src, medido) : ''
  const url = base && intento ? `${base}${base.includes('?') ? '&' : '?'}reintento=${intento}` : base

  const terminar = () => {
    clearTimeout(reloj.current)
    if (turno.current) { turno.current = false; soltarTurno() }
  }
  useEffect(() => {
    if (!conCola || !url) return
    let vivo = true
    void pedirTurno().then(() => {
      if (!vivo) { soltarTurno(); return }
      turno.current = true
      setTurnoDe(url)
      reloj.current = window.setTimeout(terminar, TURNO_MAXIMO_MS) // un pedido colgado no retiene el turno para siempre
    })
    return () => { vivo = false; terminar() }
  }, [url, conCola])

  useEffect(() => { setIntento(0); setEstado('cargando') }, [src])
  useEffect(() => () => clearTimeout(reintento.current), [])
  // Al volver la conexión, las que fallaron se piden otra vez (antes quedaban rotas hasta recargar)
  useEffect(() => {
    const alVolver = () => setEstado((e) => { if (e === 'fallo') { setIntento((x) => x + 1); return 'reintentando' } return e })
    window.addEventListener('online', alVolver)
    return () => window.removeEventListener('online', alVolver)
  }, [])

  const mostrar = !conCola ? url : turnoDe === url ? url : ''
  const espera = !perezosa && (!mostrar || estado === 'cargando' || estado === 'reintentando')
  return (
    <img ref={ref} src={mostrar || undefined} crossOrigin="anonymous" alt={alt} loading={perezosa ? 'lazy' : undefined}
      style={recorte ? estiloRecorte(recorte) : undefined}
      data-recorte={recorte ? [recorte.x, recorte.y, recorte.w, recorte.h].map((v) => v.toFixed(5)).join(' ') : undefined}
      data-espera={espera ? '1' : undefined}
      onLoad={() => { terminar(); setEstado('lista') }}
      onError={() => {
        terminar()
        if (!mostrar) return
        if (intento < REINTENTOS) {
          setEstado('reintentando')
          clearTimeout(reintento.current)
          reintento.current = window.setTimeout(() => setIntento((x) => x + 1), 2000 * 2 ** intento)
        } else { setEstado('fallo'); alFallar?.() }
      }} />
  )
}
