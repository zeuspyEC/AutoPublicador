// Foto del servidor del negocio, pedida con cuidado. Medido el 2026-12-05 con el catálogo real (302 fotos) por la puerta:
//  · La vista previa pedía ~290 fotos A LA VEZ. El túnel rápido de Cloudflare admite unas 200 en curso: el resto se
//    rechazaba y quedaba rota. Aquí se piden de a FOTOS_A_LA_VEZ, en el orden de la página (las hojas se completan de la
//    portada hacia el final, que es el orden en que se dibujan para el PDF).
//  · Se pide el tamaño que se muestra (`?lado=`), no la foto de 1600 px.
//  · Si no llega (servidor reiniciándose, señal mala) se vuelve a pedir sola: a los 2, 4 y 8 s.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { fotoAlTamano } from './objetos'

const FOTOS_A_LA_VEZ = 8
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
 */
export function FotoServidor({ src, alt, lado, escala = 2, perezosa = false }: { src: string; alt: string; lado: number | 'medir'; escala?: number; perezosa?: boolean }) {
  const ref = useRef<HTMLImageElement>(null)
  const [medido, setMedido] = useState(typeof lado === 'number' ? lado : 0)
  const [intento, setIntento] = useState(0)
  const [conTurno, setConTurno] = useState(false)
  const turno = useRef(false)
  useLayoutEffect(() => {
    if (lado !== 'medir') return
    const caja = ref.current?.parentElement // tamaño real en la hoja, sin la escala de la vista previa
    if (caja) setMedido(Math.max(caja.offsetWidth, caja.offsetHeight) * escala)
  }, [lado, escala])
  useEffect(() => { setIntento(0) }, [src])
  // Esperan turno solo las fotos del servidor que se piden enseguida. Las del teléfono (blob:) no viajan por internet, y
  // las perezosas (miniaturas) se piden recién al verse: retendrían un turno sin usarlo y frenarían las de las hojas.
  const delServidor = fotoAlTamano(src, 1) !== src
  const conCola = delServidor && !perezosa
  useEffect(() => {
    if (!conCola || !medido) return
    let vivo = true
    setConTurno(false)
    void pedirTurno().then(() => { if (vivo) { turno.current = true; setConTurno(true) } else soltarTurno() })
    return () => { vivo = false; if (turno.current) { turno.current = false; soltarTurno() } }
  }, [src, medido, intento, conCola])
  const terminar = () => { if (turno.current) { turno.current = false; soltarTurno() } }
  const base = !delServidor ? src : medido && (conTurno || !conCola) ? fotoAlTamano(src, medido) : ''
  const url = base && intento ? `${base}${base.includes('?') ? '&' : '?'}reintento=${intento}` : base
  return (
    <img ref={ref} src={url || undefined} crossOrigin="anonymous" alt={alt} loading={perezosa ? 'lazy' : undefined}
      onLoad={terminar}
      onError={() => { terminar(); if (url && intento < 3) window.setTimeout(() => setIntento((x) => Math.min(3, x + 1)), 2000 * 2 ** intento) }} />
  )
}
