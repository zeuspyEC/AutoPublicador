import { Check, TriangleAlert } from 'lucide-react'
import { Ico } from './Ico'
import { useState } from 'react'
import { GRUPOS_TITULO, LIMITE_TITULO, protegidasDe, RECOMENDADOS, textoVigente, type Variante } from '../dominio/plantillas'
import { tieneNumeroLimpio } from '../dominio/telefono'
import type { Seleccion } from '../dominio/retoques'
import type { Vehiculo } from '../dominio/tipos'
import { Copiar, SelectorNegritas } from './Copiar'
import { anotarUso } from '../servicios/uso'
import { EtiquetasFB } from './EtiquetasFB'
import { conNegritas, miles } from '../dominio/formato'
import { guardarTexto, leerTexto, useModoNegrita } from '../servicios/almacen'

interface Props {
  v: Vehiculo
  placa?: string // para saber cuándo se preparó por última vez el anuncio de cada vehículo
  titulos: Variante[]
  descripciones: Variante[]
  seleccion: Seleccion
  cambiar: (s: Seleccion) => void
  guardada: boolean
  alGuardar: () => void
  etiquetas: string[]
}


/** Variantes listas para copiar: el vendedor elige un título y una descripción (y puede retocarlos). */
export function Resultados({ v, placa, titulos, descripciones, seleccion, cambiar, guardada, alGuardar, etiquetas }: Props) {
  // Se elige por id (no por posición): al marcar o quitar etiquetas la lista cambia y la elección se conserva
  const t = titulos.find((x) => x.id === seleccion.tituloId) ?? titulos[0]
  const d = descripciones.find((x) => x.id === seleccion.descId) ?? descripciones[0]
  const textoDe = (tipo: 't' | 'd', x?: Variante) => textoVigente(v, tipo, x, seleccion)
  /** Título y descripción juntos: para enviarlos a otro vendedor o guardarlos en un chat. */
  // Negritas al copiar: lo que se ve en los campos es texto normal (se edita fácil) y al copiar sale en negrita
  const [modo, setModo] = useModoNegrita()
  const enNegrita = (texto: string, tipo: 'titulo' | 'descripcion') => conNegritas(texto, modo, protegidasDe(v), tipo)
  const completo = [enNegrita(textoDe('t', t), 'titulo'), d ? enNegrita(textoDe('d', d), 'descripcion') : ''].filter(Boolean).join('\n\n')
  // Tipo de título que se está viendo (se recuerda en este teléfono); la primera vez, los recomendados
  const [grupo, setGrupoEstado] = useState(() => leerTexto('ap.grupoTitulo') ?? RECOMENDADOS)
  const setGrupo = (g: string) => { setGrupoEstado(g); guardarTexto('ap.grupoTitulo', g) }
  const grupos = GRUPOS_TITULO.map((g) => ({ ...g, n: titulos.filter((x) => x.grupo === g.id).length })).filter((g) => g.n)
  const recomendados = titulos.filter((x) => x.recomendado)
  const grupoVisible = grupos.some((g) => g.id === grupo) || (grupo === RECOMENDADOS && recomendados.length) ? grupo : ''
  const visibles = grupoVisible === RECOMENDADOS ? recomendados : grupoVisible ? titulos.filter((x) => x.grupo === grupoVisible) : titulos
  const retocar =(clave: string, texto: string, base: string) => {
    const { [clave]: _, ...resto } = seleccion.retoques
    cambiar({ ...seleccion, retoques: texto === base ? resto : { ...resto, [clave]: { texto, base } } })
  }

  return (
    <div className="resultados">
      {v.precio && (
        <div className="precio">
          <span>Precio para Marketplace</span>
          {+v.precioAnterior > +v.precio && <s className="antes" aria-label={`Antes ${miles(v.precioAnterior)} dólares`}>${miles(v.precioAnterior)}</s>}
          <strong>${miles(v.precio)}</strong>
          <Copiar texto={v.precio} etiqueta="Copiar precio" />
        </div>
      )}

      <h3>Títulos <small>({titulos.length} variantes en {grupos.length} tipos · todos con precio y tu número)</small></h3>
      {!v.precio && <p className="aviso">Falta el precio: escríbelo en «Datos del vehículo» y aparecerá en todos los títulos.</p>}
      <SelectorNegritas modo={modo} alCambiar={setModo} />
      <div className="pestanas grupos-titulo" role="tablist" aria-label="Tipo de título">
        {recomendados.length > 0 && <button type="button" role="tab" aria-selected={grupoVisible === RECOMENDADOS} className={`pestana recomendados ${grupoVisible === RECOMENDADOS ? 'activa' : ''}`} onClick={() => setGrupo(RECOMENDADOS)}>⭐ Recomendados<small>{recomendados.length}</small></button>}
        <button type="button" role="tab" aria-selected={!grupoVisible} className={`pestana ${!grupoVisible ? 'activa' : ''}`} onClick={() => setGrupo('')}>Todos<small>{titulos.length}</small></button>
        {grupos.map((g) => (
          <button key={g.id} type="button" role="tab" aria-selected={grupoVisible === g.id} className={`pestana ${grupoVisible === g.id ? 'activa' : ''}`} onClick={() => setGrupo(g.id)}>
            {g.nombre}<small>{g.n}</small>
          </button>
        ))}
      </div>
      <div className="caja-titulos" tabIndex={0} aria-label="Variantes de título: desliza dentro de esta caja para ver todas">
      <ol className="lista-titulos">
        {visibles.map((x) => {
          const texto = textoDe('t', x)
          const largo = [...texto].length
          return (
            <li key={x.id} className={x === t ? 'elegido' : ''} onClick={() => cambiar({ ...seleccion, tituloId: x.id })}>
              {grupoVisible !== x.grupo && x.grupo && <span className="tipo-titulo">{x.nombre}</span>}
              {x.recomendado && <span className="motivo-recomendado">⭐ Recomendado · {x.recomendado}</span>}
              <textarea className="texto-titulo" aria-label={`Título ${visibles.indexOf(x) + 1}: edítalo si quieres`} rows={Math.max(2, Math.ceil(largo / 28))} value={texto} onChange={(e) => retocar('t:' + x.id, e.target.value, x.texto)} />
              <div className="fila">
                <span className={`largo ${largo > LIMITE_TITULO ? 'excede' : ''}`}>{largo}/{LIMITE_TITULO}</span>
                <Copiar texto={enNegrita(texto, 'titulo')} alCopiar={() => anotarUso('autopublicador', 'texto-copiado', { placa, detalle: { que: 'titulo', negritas: modo, recomendado: !!x.recomendado } })} />
              </div>
              {x === t && modo !== 'ninguna' && <p className="vista-negrita" aria-label="Así se pega el título">{enNegrita(texto, 'titulo')}</p>}
            </li>
          )
        })}
      </ol>
      </div>

      <h3>Descripciones <small>({descripciones.length} plantillas)</small></h3>
      <div className="pestanas" role="tablist">
        {descripciones.map((x) => (
          <button key={x.id} type="button" role="tab" aria-selected={x === d} className={`pestana ${x === d ? 'activa' : ''}`} onClick={() => cambiar({ ...seleccion, descId: x.id })}>
            {x.nombre}
          </button>
        ))}
      </div>
      {d && (
        <div className="descripcion">
          <textarea value={textoDe('d', d)} rows={18} aria-label={`Descripción ${d.nombre}`} onChange={(e) => retocar('d:' + d.id, e.target.value, d.texto)} />
          <span className="contador">{[...textoDe('d', d)].length} caracteres · {textoDe('d', d).split('\n').length} líneas</span>
          {tieneNumeroLimpio(textoDe('d', d)) && <p className="aviso"><Ico i={TriangleAlert} /> Hay un número escrito seguido: Facebook podría ocultarlo. Sepáralo con guiones o puntos.</p>}
          <div className="fila">
            <Copiar texto={enNegrita(textoDe('d', d), 'descripcion')} etiqueta="Copiar descripción" principal alCopiar={() => anotarUso('autopublicador', 'texto-copiado', { placa, detalle: { que: 'descripcion' } })} />
            <Copiar texto={completo} etiqueta="Copiar título + descripción" alCopiar={() => anotarUso('autopublicador', 'texto-copiado', { placa, detalle: { que: 'titulo-y-descripcion' } })} />
            <a className="boton secundario" href={`https://wa.me/?text=${encodeURIComponent(completo)}`} target="_blank" rel="noreferrer">Enviar por WhatsApp</a>
            <button type="button" className="boton secundario" disabled={guardada} onClick={alGuardar}>
              {guardada ? <><Ico i={Check} /> En el historial (se actualiza sola)</> : 'Guardar en el historial'}
            </button>
            {seleccion.retoques['d:' + d.id] && <button type="button" className="enlace" onClick={() => retocar('d:' + d.id, '', '')}>Deshacer mis retoques</button>}
          </div>
        </div>
      )}

      <EtiquetasFB lista={etiquetas} />
    </div>
  )
}
