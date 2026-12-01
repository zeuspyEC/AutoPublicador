import { Bell } from 'lucide-react'
import { Ico } from './Ico'
import { useState } from 'react'
import { CAMPOS_PENDIENTE, listaCampos, type CampoPendiente, type Pendiente } from '../dominio/pendientes'

interface Props {
  lista: Pendiente[]
  completar: (p: Pendiente, campo: CampoPendiente, valor: string) => void
  abrir?: (p: Pendiente) => void
  textoAbrir?: (p: Pendiente) => string
  titulo?: string
  vacio?: string
}

/** Avisos de datos por completar: cada dato que falta se escribe ahí mismo y se guarda en todo el sistema. */
export function Pendientes({ lista, completar, abrir, textoAbrir = () => 'Abrir', titulo = 'Datos por completar', vacio = 'Todo al día: ningún vehículo tiene datos importantes por completar' }: Props) {
  const importantes = lista.filter((p) => p.importantes > 0).length
  return (
    <section className="pendientes" aria-label={titulo}>
      <h3><Ico i={Bell} /> {titulo} {lista.length > 0 && <small>({importantes ? `${importantes} con datos importantes` : `${lista.length} con detalles`})</small>}</h3>
      {!lista.length ? <p className="aviso ok">{vacio}</p> : (
        <ul className="lista-pendientes">
          {lista.map((p) => (
            <li key={p.clave} className={p.importantes ? 'importante' : ''}>
              <div className="cabeza-pendiente">
                <strong>{p.nombre}</strong>
                {p.placa && !p.nombre.includes(p.placa) && <span className="chapa">{p.placa}</span>}
                {abrir && <button type="button" className="enlace" onClick={() => abrir(p)}>{textoAbrir(p)}</button>}
              </div>
              <p className="ayuda">Falta: {listaCampos(p.faltan)}</p>
              <div className="campos-pendientes">
                {p.faltan.map((c) => <CampoRapido key={c} campo={c} alGuardar={(v) => completar(p, c, v)} abrir={abrir && (() => abrir(p))} />)}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function CampoRapido({ campo, alGuardar, abrir }: { campo: CampoPendiente; alGuardar: (v: string) => void; abrir?: () => void }) {
  const [valor, setValor] = useState('')
  const info = CAMPOS_PENDIENTE[campo]
  if (info.tipo === 'fotos') return (
    <div className="campo-rapido fotos"><span>{info.nombre}</span>{abrir ? <button type="button" className="boton secundario" onClick={abrir}>Agregar fotos</button> : <small>Agrégalas en el catálogo</small>}</div>
  )
  const guardar = () => { if (valor.trim()) { alGuardar(valor); setValor('') } }
  return (
    <form className={`campo-rapido${info.importante ? ' importante' : ''}`} onSubmit={(e) => { e.preventDefault(); guardar() }}>
      <label>
        <span>{info.nombre}{info.importante && <b aria-hidden="true"> •</b>}</span>
        {info.tipo === 'transmision' || info.tipo === 'combustible' ? (
          <select value={valor} aria-label={info.nombre} onChange={(e) => { setValor(e.target.value); if (e.target.value) alGuardar(e.target.value) }}>
            <option value="">—</option>
            {(info.tipo === 'transmision' ? ['Manual', 'Automática'] : ['Gasolina', 'Diésel', 'Híbrido', 'Eléctrico', 'GLP']).map((o) => <option key={o}>{o}</option>)}
          </select>
        ) : (
          <input value={valor} aria-label={info.nombre} placeholder={info.ayuda} inputMode={info.tipo === 'numero' ? 'numeric' : undefined}
            onChange={(e) => setValor(info.tipo === 'numero' ? e.target.value.replace(/[^\d.,]/g, '') : e.target.value)} />
        )}
      </label>
      {info.tipo !== 'transmision' && info.tipo !== 'combustible' && <button type="submit" className="boton secundario" disabled={!valor.trim()}>Guardar</button>}
    </form>
  )
}
