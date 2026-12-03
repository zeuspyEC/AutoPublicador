import { Check } from 'lucide-react'
import { Ico } from './Ico'
import { useEffect, useRef, useState } from 'react'
import { copiar } from '../servicios/almacen'

interface Props {
  texto?: string
  etiqueta?: string
  principal?: boolean
  etiquetaOk?: string // lo que dice al terminar («Copiado», «Enlace listo»…)
  accion?: () => Promise<boolean> // en vez de copiar «texto» (p. ej., compartir)
  className?: string
  alCopiar?: () => void // p. ej., anotarlo en la bitácora de uso
}

/**
 * Botón «Copiar» que confirma SIN cambiar de forma ni de tamaño: el color se rellena de izquierda a derecha y el texto
 * se desliza a «✓ Copiado» en el mismo espacio (las leyendas ocupan la misma celda, así el ancho nunca salta).
 */
export function Copiar({ texto = '', etiqueta = 'Copiar', principal = false, etiquetaOk = 'Copiado', accion, className = '', alCopiar }: Props) {
  const [estado, setEstado] = useState<'' | 'ok' | 'error'>('')
  const reloj = useRef(0)
  useEffect(() => () => clearTimeout(reloj.current), [])
  return (
    <button
      type="button"
      className={`boton copiar ${principal ? 'principal' : 'secundario'} ${estado} ${className}`}
      onClick={async () => {
        const ok = accion ? await accion() : await copiar(texto)
        if (ok) alCopiar?.()
        if (ok) try { navigator.vibrate?.(30) } catch { /* sin vibración */ }
        setEstado(ok ? 'ok' : 'error')
        clearTimeout(reloj.current)
        reloj.current = window.setTimeout(() => setEstado(''), 1600)
      }}
    >
      <span className="copiar-capas" aria-hidden="true">
        <span className="copiar-normal">{etiqueta}</span>
        <span className="copiar-ok"><Ico i={Check} /> {etiquetaOk}</span>
        {estado === 'error' && <span className="copiar-error">No se pudo</span>}
      </span>
      <span className="solo-lectores">{etiqueta}</span>
      <span className="solo-lectores" aria-live="polite">{estado === 'ok' ? etiquetaOk : estado === 'error' ? 'No se pudo copiar' : ''}</span>
    </button>
  )
}
