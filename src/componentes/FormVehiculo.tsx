import { TrendingDown, X } from 'lucide-react'
import { Ico } from './Ico'
import { useRef, useState } from 'react'
import { motivoInvalida, partirLista } from '../dominio/etiquetas'
import { TIPO_MOTO, type Origen, type Origenes, type Vehiculo } from '../dominio/tipos'

const miles = (d: string) => (+d).toLocaleString('es-EC').replace(/,/g, '.')
const sinTildes = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()

const ETIQUETA_ORIGEN: Record<Origen, string> = { texto: 'de tu texto', sri: 'SRI', amt: 'revisión técnica (AMT)', wikipedia: 'Wikipedia', google: 'búsqueda anterior', manual: 'editado', catalogo: 'catálogo', auto: 'automático' }

interface Props {
  v: Vehiculo
  origenes: Origenes
  faltantes: (keyof Vehiculo)[]
  cambiar: <K extends keyof Vehiculo>(campo: K, valor: Vehiculo[K]) => void
  cambiarPrecio?: (valor: string, base: number) => void // detecta la rebaja respecto al precio con el que se empezó
  etiquetas: string[] // etiquetas propias disponibles
  guardarEtiquetas: (e: string[]) => void
}

/** Formulario editable con todos los datos del vehículo; cada campo muestra de dónde salió. */
export function FormVehiculo({ v, origenes, faltantes, cambiar, cambiarPrecio, etiquetas, guardarEtiquetas }: Props) {
  const [nuevaEtiqueta, setNuevaEtiqueta] = useState('')
  const [errorEtiqueta, setErrorEtiqueta] = useState('')
  const disponibles = [...new Set([...etiquetas, ...v.etiquetas])]
  const [nuevoEquipo, setNuevoEquipo] = useState('')
  const precioBase = useRef(0) // precio al empezar a editarlo (el que estaba publicado)
  /** Agrega cada característica escrita (separadas por coma, «y» o «+»), sin repetir ninguna. */
  function agregarEquipo() {
    const nuevos = partirLista(nuevoEquipo).filter((n, i, a) => !v.equipamiento.some((e) => sinTildes(e) === sinTildes(n)) && a.findIndex((x) => sinTildes(x) === sinTildes(n)) === i)
    if (nuevos.length) cambiar('equipamiento', [...v.equipamiento, ...nuevos])
    setNuevoEquipo('')
  }

  const marca = (k: keyof Vehiculo) => {
    const o = origenes[k]
    return o ? <em className={`origen ${o}`}>{ETIQUETA_ORIGEN[o]}</em> : faltantes.includes(k) ? <em className="origen falta">falta</em> : null
  }
  const texto = (k: keyof Vehiculo, etiqueta: string, props: { placeholder?: string; inputMode?: 'numeric' | 'decimal'; lista?: string } = {}) => (
    <label className={`campo ${faltantes.includes(k) && !v[k] ? 'faltante' : ''}`}>
      <span>{etiqueta} {marca(k)}</span>
      <input value={v[k] as string} placeholder={props.placeholder} inputMode={props.inputMode} list={props.lista}
        onChange={(e) => cambiar(k, (props.inputMode === 'numeric' ? e.target.value.replace(/\D/g, '') : props.inputMode === 'decimal' ? e.target.value.replace(',', '.').replace(/[^\d.]/g, '') : e.target.value) as never)} />
    </label>
  )
  const casilla = (k: keyof Vehiculo, etiqueta: string) => (
    <label className="casilla">
      <input type="checkbox" checked={v[k] as boolean} onChange={(e) => cambiar(k, e.target.checked as never)} />
      <span>{etiqueta}</span>
    </label>
  )

  // Una moto no tiene puertas ni tracción; su «carrocería» es el tipo (moto, scooter, enduro…) y el motor va en cc
  const moto = TIPO_MOTO.test(v.carroceria)
  return (
    <div className="form-vehiculo">
      <div className="rejilla">
        {texto('marca', 'Marca')}
        {texto('modelo', 'Modelo')}
        {texto('version', 'Versión', { placeholder: 'XT, GLS, LTZ…' })}
        {texto('anio', 'Año', { inputMode: 'numeric', placeholder: '2015' })}
        {texto('motor', 'Motor', { placeholder: moto ? '150 cc' : '1.6 o 150 cc' })}
        <label className={`campo ${faltantes.includes('transmision') && !v.transmision ? 'faltante' : ''}`}>
          <span>Transmisión {marca('transmision')}</span>
          <select value={v.transmision} onChange={(e) => cambiar('transmision', e.target.value as Vehiculo['transmision'])}>
            <option value="">—</option><option>Manual</option><option>Automática</option>
          </select>
        </label>
        {texto('combustible', 'Combustible', { lista: 'lista-combustible' })}
        {texto('kilometraje', 'Kilometraje', { inputMode: 'numeric', placeholder: '120000' })}
        {!moto && texto('traccion', 'Tracción', { placeholder: 'Delantera, 4x4…' })}
        {texto('carroceria', moto ? 'Tipo' : 'Carrocería', { placeholder: moto ? 'Moto, scooter, enduro…' : 'Sedán, SUV…' })}
        {!moto && texto('puertas', 'Puertas', { inputMode: 'numeric' })}
        {texto('color', 'Color')}
        {texto('procedencia', 'Procedencia', { placeholder: 'Ecuador, Argentina…' })}
        {texto('matricula', 'Matrícula', { placeholder: 'Al día 2025' })}
        <label className={`campo ${faltantes.includes('precio') && !v.precio ? 'faltante' : ''}`}>
          <span>Precio ($) {marca('precio')}</span>
          <input value={v.precio} inputMode="numeric" aria-label="Precio"
            onFocus={() => { precioBase.current = +v.precio || 0 }}
            onChange={(e) => { const x = e.target.value.replace(/\D/g, ''); if (cambiarPrecio) cambiarPrecio(x, precioBase.current); else cambiar('precio', x) }} />
        </label>
        {texto('precioAnterior', 'Precio anterior ($)', { inputMode: 'numeric', placeholder: 'opcional' })}
        {texto('deuda', 'Valores pendientes SRI ($)', { inputMode: 'decimal', placeholder: '0.00' })}
      </div>
      <datalist id="lista-combustible"><option>Gasolina</option><option>Diésel</option><option>Híbrido</option><option>Eléctrico</option></datalist>
      {+v.precioAnterior > +v.precio && +v.precio > 0 ? (
        <p className="aviso ok rebaja" role="status">
          <Ico i={TrendingDown} /> Bajó de precio: antes ${miles(v.precioAnterior)} → ahora ${miles(v.precio)}. Los títulos «Nuevo precio», las descripciones y las respuestas lo anuncian.{' '}
          <button type="button" className="enlace" onClick={() => cambiar('precioAnterior', '')}>No anunciar la rebaja</button>
        </p>
      ) : !v.precio && <p className="aviso">Escribe el precio: todos los títulos lo llevan junto a tu número.</p>}

      <div className="campo">
        <span>Equipamiento {marca('equipamiento')}</span>
        <div className="chips">
          {v.equipamiento.map((e) => (
            <button key={e} type="button" className="chip activo" title="Quitar" onClick={() => cambiar('equipamiento', v.equipamiento.filter((x) => x !== e))}>
              {e} <Ico i={X} />
            </button>
          ))}
          <form className="agregar" onSubmit={(ev) => { ev.preventDefault(); agregarEquipo() }}>
            <input value={nuevoEquipo} onChange={(e) => setNuevoEquipo(e.target.value)} placeholder="Agregar (separa con comas)…" aria-label="Agregar equipamiento" />
            <button type="submit" className="chip mas" aria-label="Agregar equipamiento" disabled={!nuevoEquipo.trim()}>＋</button>
          </form>
        </div>
      </div>

      <label className="campo">
        <span>Estado / detalles {marca('notas')}</span>
        <input value={v.notas} onChange={(e) => cambiar('notas', e.target.value)} placeholder="Único dueño, excelente estado…" />
      </label>

      <div className="casillas">
        {casilla('ceroMultas', 'Cero multas')}
        {casilla('aTodaPrueba', 'A toda prueba')}
        {casilla('fullEquipo', 'Full equipo')}
        {casilla('negociable', v.negociable ? 'Negociable' : 'Negociable (ahora: precio fijo)')}
        {casilla('recibeCambio', 'Recibe cambio')}
        {+(v.deuda || 0) > 0 && casilla('mostrarDeuda', `Mencionar la deuda ($${(+v.deuda).toFixed(2).replace('.', ',')}) junto al precio`)}
        {disponibles.map((e) => (
          <span key={e} className="casilla">
            <label>
              <input type="checkbox" checked={v.etiquetas.includes(e)} onChange={(x) => cambiar('etiquetas', x.target.checked ? [...v.etiquetas, e] : v.etiquetas.filter((y) => y !== e))} />
              <span>{e}</span>
            </label>
            <button type="button" className="icono" aria-label={`Eliminar la etiqueta ${e}`} onClick={() => {
              if (!confirm(`¿Eliminar la etiqueta «${e}» de tu lista?`)) return
              guardarEtiquetas(etiquetas.filter((y) => y !== e)); cambiar('etiquetas', v.etiquetas.filter((y) => y !== e))
            }}><Ico i={X} /></button>
          </span>
        ))}
      </div>
      <form className="fila nueva-etiqueta" onSubmit={(ev) => {
        ev.preventDefault()
        // Varias a la vez, separadas por comas: cada una queda como su propia etiqueta (nunca todo junto en una)
        const lista = partirLista(nuevaEtiqueta)
        if (!lista.length) { setErrorEtiqueta(motivoInvalida('', disponibles)); return }
        const nuevas: string[] = [], malas: string[] = []
        for (const n of lista) { const m = motivoInvalida(n, [...disponibles, ...nuevas]); if (m) malas.push(`«${n}»: ${m}`); else nuevas.push(n) }
        setErrorEtiqueta(malas.join(' '))
        if (!nuevas.length) return
        guardarEtiquetas([...etiquetas, ...nuevas]); cambiar('etiquetas', [...v.etiquetas, ...nuevas]); setNuevaEtiqueta(malas.length ? lista.filter((x) => !nuevas.includes(x)).join(', ') : '')
      }}>
        <input value={nuevaEtiqueta} maxLength={120} onChange={(e) => { setNuevaEtiqueta(e.target.value); setErrorEtiqueta('') }} placeholder="Nuevas etiquetas: llantas nuevas, único dueño…" aria-label="Nueva etiqueta" />
        <button className="boton secundario" type="submit">Agregar</button>
      </form>
      {errorEtiqueta && <p className="aviso">{errorEtiqueta}</p>}
      <p className="ayuda">Cada etiqueta marcada o quitada se refleja al instante en todos los títulos, descripciones y respuestas.</p>
      {+(v.deuda || 0) > 0 && (
        <p className="ayuda">
          {v.mostrarDeuda
            ? 'La deuda aparece en la línea del precio.'
            : 'Tú decides: la deuda no se menciona en la publicación (tampoco se publica «matrícula al día»).'}
        </p>
      )}
    </div>
  )
}
