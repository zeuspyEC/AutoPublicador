import { Check, ClipboardPaste, TriangleAlert } from 'lucide-react'
import { Ico } from './Ico'
import { useState } from 'react'
import type { Hallazgo, Investigacion } from '../servicios/investigador'
import { SRI_PAGINA, urlBaseSri } from '../servicios/placa'
import type { Vehiculo } from '../dominio/tipos'
import { valorParaCampo } from '../dominio/fusion'

export type EstadoInvestigacion = { estado: 'inactivo' | 'buscando' | 'listo' | 'error'; resultado?: Investigacion; error?: string; sinAcceso?: boolean }

interface Props {
  v: Vehiculo
  placa: string
  sri: EstadoInvestigacion
  wikipedia: EstadoInvestigacion
  pegarSri: (texto: string) => boolean
  aplicar: (h: Hallazgo, valor: string) => void
}

/** Valor que se pone en el campo a partir de una opción encontrada («Hatchback 3 y 5 puertas» → «Hatchback»). */
export { valorParaCampo }

function yaAplicado(v: Vehiculo, h: Hallazgo, opcion: string): boolean {
  if (!h.campo) return false
  const actual = v[h.campo]
  const valor = valorParaCampo(h.campo, opcion)
  return Array.isArray(actual) ? actual.includes(valor) : String(actual).toLowerCase() === valor.toLowerCase()
}

function Lista({ titulo, est, v, aplicar }: { titulo: string; est: EstadoInvestigacion; v: Vehiculo; aplicar: Props['aplicar'] }) {
  if (est.estado === 'inactivo') return null
  if (est.estado === 'buscando') return <p className="cargando">Consultando {titulo}…</p>
  if (est.estado === 'error') return <p className="aviso error"><Ico i={TriangleAlert} /> {titulo}: {est.error}</p>
  const r = est.resultado!
  return (
    <section className="fuente-bloque">
      <h4>{titulo}</h4>
      {r.resumen && <p className="resumen">{r.resumen}</p>}
      {r.avisos.map((a) => <p key={a} className="aviso"><Ico i={TriangleAlert} /> {a}</p>)}
      {r.hallazgos.length === 0 && r.avisos.length === 0 && <p className="ayuda">No se encontraron datos adicionales.</p>}
      <ul className="hallazgos">
        {r.hallazgos.map((h, i) => (
          <li key={i}>
            <div><strong>{h.etiqueta}:</strong> {h.valor}</div>
            {h.campo && h.opciones && h.opciones.length > 0 && (
              <div className="chips">
                {h.opciones.map((o) => {
                  const hecho = yaAplicado(v, h, o)
                  return (
                    <button key={o} type="button" className={`chip ${hecho ? 'activo' : ''}`} disabled={hecho} onClick={() => aplicar(h, o)}>
                      {hecho ? <><Ico i={Check} /> </> : 'Usar: '}{h.campo === 'motor' ? `${o} L` : o}
                    </button>
                  )
                })}
              </div>
            )}
            <a className="fuente" href={h.fuente.url} target="_blank" rel="noreferrer">Fuente: {h.fuente.nombre}</a>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Respaldo cuando el navegador no puede consultar el SRI: abrir la consulta y pegar el resultado. */
function PegarSri({ placa, pegar }: { placa: string; pegar: Props['pegarSri'] }) {
  const [texto, setTexto] = useState('')
  const [fallo, setFallo] = useState(false)
  return (
    <div className="pegar">
      <p className="ayuda"><strong>Consulta manual (siempre funciona):</strong></p>
      <ol className="ayuda pasos">
        <li>Abre <a href={urlBaseSri(placa)} target="_blank" rel="noreferrer">los datos del SRI de la placa {placa}</a>, selecciona todo y cópialo.
          {' '}(También puedes usar la <a href={SRI_PAGINA} target="_blank" rel="noreferrer">consulta del SRI</a> y copiar la información del vehículo.)</li>
        <li>Vuelve aquí y pulsa «Pegar del portapapeles» (o pégalo en el cuadro).</li>
      </ol>
      <textarea rows={4} value={texto} onChange={(e) => { setTexto(e.target.value); setFallo(false) }} placeholder='{"descripcionMarca":"CHEVROLET", …}  o  Marca: CHEVROLET …' />
      <div className="fila">
        <button type="button" className="boton principal" onClick={async () => {
          // Un toque: lee lo copiado y lo usa (el navegador puede pedir permiso para leer el portapapeles)
          try {
            const t = await navigator.clipboard.readText()
            setTexto(t)
            setFallo(!pegar(t))
          } catch { setFallo(true) }
        }}><Ico i={ClipboardPaste} /> Pegar del portapapeles</button>
        <button type="button" className="boton secundario" disabled={!texto.trim()} onClick={() => setFallo(!pegar(texto))}>Usar lo escrito</button>
      </div>
      {fallo && <p className="aviso">No se reconocieron datos del SRI en lo pegado. Copia la información del vehículo (marca, modelo, año…).</p>}
    </div>
  )
}

/** Datos reales con su fuente (SRI por placa, AMT y Wikipedia); el vendedor decide qué usar. */
export function PanelInvestigacion(p: Props) {
  const { v } = p
  return (
    <div className="panel-investigacion">
      {p.placa && (
        <>
          <Lista titulo={`SRI · placa ${p.placa}`} est={p.sri} v={v} aplicar={p.aplicar} />
          {p.sri.estado === 'error' && <PegarSri placa={p.placa} pegar={p.pegarSri} />}
        </>
      )}
      {!v.modelo && !p.placa && <p className="ayuda">Escribe al menos la marca y el modelo (o la placa) para buscar sus datos reales.</p>}
      <Lista titulo="Wikipedia" est={p.wikipedia} v={v} aplicar={p.aplicar} />
    </div>
  )
}
