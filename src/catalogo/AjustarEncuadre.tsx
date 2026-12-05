// Ajustar a mano el encuadre de una foto: se marca el vehículo arrastrando un rectángulo sobre la foto. Lo elegido a mano
// manda sobre el encuadre automático del servidor (servidor-local/encuadre.py) en las miniaturas, la vista previa y el PDF.
// «Automático» vuelve al detectado; «Foto completa» la muestra centrada, sin acercar.
import { useEffect, useRef, useState, type KeyboardEvent as EventoTecla, type PointerEvent as EventoPuntero } from 'react'
import { estiloRecorte, fotoAlTamano, recorteFoto, type Encuadre } from './objetos'
import type { EncuadrePedido, Foto } from './repositorio'

type Rect = { x: number; y: number; w: number; h: number }
const MINIMO = 0.05 // el servidor no acepta encuadres más chicos (fracción de la foto)
const ASPECTO_FICHA = 410 / 290 // foto principal de la ficha del PDF

const rectDe = (e: Encuadre | null | undefined): Rect | null =>
  e && !e.ninguno && [e.x, e.y, e.w, e.h].every((v) => typeof v === 'number') ? { x: e.x!, y: e.y!, w: e.w!, h: e.h! } : null

export function AjustarEncuadre({ foto, alGuardar, alCerrar }: {
  foto: Foto
  alGuardar: (valor: EncuadrePedido) => Promise<void>
  alCerrar: () => void
}) {
  const dialogo = useRef<HTMLDialogElement>(null)
  const area = useRef<HTMLDivElement>(null)
  const inicio = useRef<{ x: number; y: number } | null>(null)
  const [rect, setRect] = useState<Rect | null>(() => rectDe(foto.encuadre))
  const [cambiado, setCambiado] = useState(false)
  const [guardando, setGuardando] = useState('')
  const [error, setError] = useState('')
  const [medidas, setMedidas] = useState<{ ancho: number; alto: number } | null>(foto.ancho && foto.alto ? { ancho: foto.ancho, alto: foto.alto } : null)

  useEffect(() => {
    const d = dialogo.current
    const antes = document.activeElement as HTMLElement | null // al cerrar, el foco vuelve al botón que lo abrió
    if (d && !d.open) d.showModal()
    return () => { antes?.focus?.() }
  }, [])

  const punto = (ev: EventoPuntero<HTMLDivElement>) => {
    const r = area.current!.getBoundingClientRect()
    return { x: Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)), y: Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height)) }
  }
  const mover = (ev: EventoPuntero<HTMLDivElement>) => {
    if (!inicio.current) return
    if (ev.pointerType === 'mouse' && ev.buttons === 0) { inicio.current = null; return } // se soltó fuera: no sigue «pegado»
    const p = punto(ev), a = inicio.current
    setRect({ x: Math.min(a.x, p.x), y: Math.min(a.y, p.y), w: Math.abs(p.x - a.x), h: Math.abs(p.y - a.y) })
    setCambiado(true)
  }
  const valido = !!rect && rect.w >= MINIMO && rect.h >= MINIMO
  // Teclado: flechas mueven el recuadro, Mayús + flechas cambian su tamaño (sin ratón ni dedo también se puede)
  const teclado = (ev: EventoTecla<HTMLDivElement>) => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[ev.key]
    if (!d) return
    ev.preventDefault()
    const paso = 0.02, r = rect ?? { x: 0.1, y: 0.1, w: 0.8, h: 0.8 }
    const n = ev.shiftKey
      ? { ...r, w: Math.min(1 - r.x, Math.max(MINIMO, r.w + d[0] * paso)), h: Math.min(1 - r.y, Math.max(MINIMO, r.h + d[1] * paso)) }
      : { ...r, x: Math.min(1 - r.w, Math.max(0, r.x + d[0] * paso)), y: Math.min(1 - r.h, Math.max(0, r.y + d[1] * paso)) }
    setRect(n); setCambiado(true)
  }

  async function guardar(valor: EncuadrePedido, texto: string) {
    setGuardando(texto); setError('')
    // Si falla, el diálogo sigue abierto con lo marcado y dice por qué (antes se cerraba y se perdía el recuadro)
    try { await alGuardar(valor); alCerrar() }
    catch (e) { setError(`No se pudo guardar: ${(e as Error).message}. Revisa la conexión y vuelve a intentar.`) }
    finally { setGuardando('') }
  }
  const vista = medidas && rect && valido ? recorteFoto(rect, medidas.ancho, medidas.alto, ASPECTO_FICHA) : null
  const origen = foto.encuadre?.manual ? (foto.encuadre.ninguno ? 'Elegiste mostrarla completa.' : 'Encuadre elegido a mano.')
    : rectDe(foto.encuadre) ? 'Encuadre automático (detectado por el servidor).'
    : foto.url.startsWith('blob:') ? 'Sin encuadre: la detección automática la hace el servidor del negocio cuando la foto se sube; mientras tanto puedes marcarlo a mano.'
    : 'Sin encuadre: se muestra centrada.'

  return (
    <dialog ref={dialogo} className="dialogo-encuadre" aria-labelledby="t-encuadre" onClose={alCerrar} onCancel={alCerrar}>
      <h2 id="t-encuadre">Encuadre de la foto</h2>
      <p className="ayuda">{origen} Arrastra sobre la foto para marcar el vehículo: es lo que siempre se verá entero y centrado en
        las miniaturas y en el PDF.</p>
      <div ref={area} className="area-encuadre" role="application" tabIndex={0} onKeyDown={teclado}
        aria-label="Arrastra para marcar el vehículo. Con el teclado: flechas para mover el recuadro, Mayús más flechas para cambiar su tamaño"
        onPointerDown={(ev) => {
          try { ev.currentTarget.setPointerCapture(ev.pointerId) } catch { /* sin captura el arrastre funciona igual dentro de la foto */ }
          inicio.current = punto(ev); setRect(null); setCambiado(true)
        }}
        onPointerMove={mover}
        onPointerUp={(ev) => { mover(ev); inicio.current = null }}
        onPointerCancel={() => { inicio.current = null }}>
        <img src={fotoAlTamano(foto.url, 720)} crossOrigin="anonymous" alt="" draggable={false}
          onLoad={(e) => { if (!medidas) setMedidas({ ancho: e.currentTarget.naturalWidth, alto: e.currentTarget.naturalHeight }) }} />
        {rect && <span className={`marco-encuadre${valido ? '' : ' chico'}`} style={{ left: `${rect.x * 100}%`, top: `${rect.y * 100}%`, width: `${rect.w * 100}%`, height: `${rect.h * 100}%` }} />}
      </div>
      {rect && !valido && <p className="aviso" role="status">El recuadro es muy chico: marca el vehículo completo.</p>}
      {error && <p className="aviso" role="alert">{error}</p>}
      {vista && (
        <figure className="vista-encuadre">
          <div><img src={fotoAlTamano(foto.url, 720)} crossOrigin="anonymous" alt="" style={estiloRecorte(vista)} /></div>
          <figcaption>Así queda en la ficha del PDF</figcaption>
        </figure>
      )}
      <div className="acciones-encuadre">
        <button type="button" className="boton principal" disabled={!valido || !cambiado || !!guardando}
          onClick={() => void guardar({ x: rect!.x, y: rect!.y, w: rect!.w, h: rect!.h }, 'Guardando…')}>{guardando === 'Guardando…' ? guardando : 'Guardar encuadre'}</button>
        <button type="button" className="boton secundario" disabled={!!guardando} onClick={() => void guardar({ auto: true }, 'auto')}>Automático</button>
        <button type="button" className="boton secundario" disabled={!!guardando} onClick={() => void guardar({ ninguno: true }, 'ninguno')}>Foto completa</button>
        <button type="button" className="boton secundario" disabled={!!guardando} onClick={alCerrar}>Cancelar</button>
      </div>
    </dialog>
  )
}
