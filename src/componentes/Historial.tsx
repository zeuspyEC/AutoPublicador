import { FileText, Trash2, TrendingDown } from 'lucide-react'
import { Ico } from './Ico'
import { useMemo, useState } from 'react'
import { protegidasDe, publicacionVigente } from '../dominio/plantillas'
import { migrar } from '../dominio/etiquetas'
import { buscarEnHistorial, contarEstados, diasDesde, estadoDe, ESTADOS, haceCuanto } from '../dominio/historial'
import { etiquetasMarketplace } from '../dominio/marketplace'
import { VEHICULO_VACIO } from '../dominio/tipos'
import { leerModoNegrita, type EstadoVenta, type PlacaConsultada, type Publicacion } from '../servicios/almacen'
import { Copiar } from './Copiar'
import { VariasPlacas } from './VariasPlacas'
import { publicacionDeUnidad, unidadesCatalogo } from '../servicios/sincronizar'
import { nombreCorto, type Unidad } from '../catalogo/inventario'
import { normalizarPlaca } from '../servicios/placa'
import { guardaConsultas, ponerGuardaConsultas } from '../servicios/registroPlacas'

import type { Ajustes, Perfil } from '../dominio/tipos'
import { conNegritas, fechaHora, miles, plano } from '../dominio/formato'

interface Props {
  lista: Publicacion[]
  placas: PlacaConsultada[]
  unidades: Unidad[]
  abrirUnidad: (u: Unidad) => void
  abrir: (p: Publicacion) => void
  duplicar: (p: Publicacion) => void
  borrar: (id: string) => void
  cambiarEstado: (id: string, estado: EstadoVenta) => void
  usarPlaca: (p: PlacaConsultada) => void
  borrarPlaca: (placa: string) => void
  perfil: Perfil | null
  ajustes: Ajustes
  refrescar: () => void
}

/** Pasada una semana conviene volver a subir la publicación en Marketplace para que aparezca otra vez arriba. */
const DIAS_RECORDAR = 7

export function Historial({ lista, placas, unidades, abrirUnidad, abrir, duplicar, borrar, cambiarEstado, usarPlaca, borrarPlaca, perfil, ajustes, refrescar }: Props) {
  const [consulta, setConsulta] = useState('')
  const [filtro, setFiltro] = useState<EstadoVenta | 'todos'>('todos')
  const [consultaPlacas, setConsultaPlacas] = useState('')
  const [guardarConsultas, setGuardarConsultas] = useState(guardaConsultas)
  // El texto de cada publicación se arma con su vehículo y el perfil y ajustes de ahora: nunca queda desactualizado
  const vigentes = useMemo(() => buscarEnHistorial(lista, consulta, filtro).map((p) => {
    const v = migrar(p.vehiculo, VEHICULO_VACIO, (c) => p.origenes?.[c] === 'manual')
    return { ...p, etiquetas: etiquetasMarketplace(v, ajustes.ubicacion), ...(p.seleccion && perfil ? publicacionVigente({ v, perfil, beneficios: ajustes.beneficios, ubicacion: ajustes.ubicacion }, p.seleccion) : {}) }
  }), [lista, perfil, ajustes, consulta, filtro])
  const cuenta = useMemo(() => contarEstados(lista), [lista])
  const placasVisibles = useMemo(() => {
    const palabras = plano(consultaPlacas).replace(/[^a-z0-9 ]/g, '').split(/\s+/).filter(Boolean)
    return palabras.length ? placas.filter((p) => palabras.every((w) => plano(`${p.placa} ${p.resumen}`).includes(w))) : placas
  }, [placas, consultaPlacas])
  // Los que entraron solos (carpeta compartida) o desde el catálogo no tienen publicación guardada: aquí se copian o se abren
  const sinPublicar = useMemo(() => {
    const con = new Set(lista.map((p) => normalizarPlaca(p.placa ?? '')))
    return unidades.filter((u) => u.estado !== 'vendido' && !con.has(u.placa)).map((u) => ({ u, nombre: nombreCorto(u), p: publicacionDeUnidad(u, [], perfil, ajustes) }))
      .sort((a, b) => b.u.agregado.localeCompare(a.u.agregado))
  }, [unidades, lista, perfil, ajustes])

  return (
    <div className="ajustes">
      {perfil && <VariasPlacas perfil={perfil} ajustes={ajustes} alGuardar={refrescar} />}
      {sinPublicar.length > 0 && (
        <section className="tarjeta" aria-labelledby="t-del-catalogo">
          <h2 id="t-del-catalogo">Del catálogo, por publicar ({sinPublicar.length})</h2>
          <p className="ayuda">Vehículos del catálogo que todavía no tienen una publicación guardada, los más nuevos primero. Copia su texto o ábrelos para ver todas las variaciones.</p>
          <ul className="historial">
            {sinPublicar.map(({ u, nombre, p }) => (
              <li key={u.placa} className="tarjeta">
                <div className="cabecera-historial">
                  <strong><span className="chapa">{u.placa}</span> {nombre}</strong>
                  <div className="meta-historial">
                    <span className="insignia">{u.precio > 0 ? `$${miles(u.precio)}` : 'Precio pendiente'}</span>
                    {u.estado === 'reservado' && <span className="estado reservado">Reservado</span>}
                  </div>
                </div>
                <div className="fila">
                  {p.vehiculo.modelo && <Copiar texto={conNegritas(p.titulo, leerModoNegrita(), protegidasDe(p.vehiculo))} etiqueta="Copiar título" />}
                  {p.vehiculo.modelo && <Copiar texto={conNegritas(p.descripcion, leerModoNegrita(), [], 'descripcion')} etiqueta="Copiar descripción" />}
                  <button type="button" className="boton secundario" onClick={() => abrirUnidad(u)}>Ver títulos y descripciones</button>
                </div>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="tarjeta" aria-labelledby="t-publicaciones">
        <h2 id="t-publicaciones">Publicaciones guardadas</h2>
        {!lista.length && <p className="vacio">Todavía no has guardado publicaciones. Genera una y pulsa «Guardar en el historial».</p>}
        {lista.length > 0 && (
          <div className="buscador">
            <input type="search" value={consulta} onChange={(e) => setConsulta(e.target.value)} placeholder="Buscar por placa, marca, modelo, año o color" aria-label="Buscar publicaciones" />
            <div className="resumen-estados" role="group" aria-label="Filtrar por estado">
              <button type="button" className={`chip ${filtro === 'todos' ? 'activo' : ''}`} aria-pressed={filtro === 'todos'} onClick={() => setFiltro('todos')}>Todas ({lista.length})</button>
              {ESTADOS.map((e) => (
                <button key={e.id} type="button" className={`chip ${filtro === e.id ? 'activo' : ''}`} aria-pressed={filtro === e.id} onClick={() => setFiltro(e.id)}>
                  {e.icono} {e.nombre} ({cuenta[e.id]})
                </button>
              ))}
            </div>
          </div>
        )}
        {lista.length > 0 && !vigentes.length && <p className="vacio">Ninguna publicación coincide con la búsqueda.</p>}
        <ul className="historial">
          {vigentes.map((p) => {
            const estado = estadoDe(p)
            const info = ESTADOS.find((e) => e.id === estado)!
            const original = lista.find((x) => x.id === p.id)!
            const dias = diasDesde(p.fecha)
            return (
              <li key={p.id} className={`tarjeta ${estado}`}>
                <div className="cabecera-historial">
                  <strong>{p.placa && <><span className="chapa">{p.placa}</span> </>}{p.titulo}</strong>
                  <div className="meta-historial">
                    <span className={`estado ${estado}`}>{info.icono} {info.nombre}</span>
                    <span title={fechaHora(p.fecha)}>Guardada {haceCuanto(p.fecha)}</span>
                    {+p.vehiculo.precioAnterior > +p.vehiculo.precio && +p.vehiculo.precio > 0 && <span className="insignia rebaja"><Ico i={TrendingDown} /> Bajó de ${miles(p.vehiculo.precioAnterior)} a ${miles(p.vehiculo.precio)}</span>}
                    {p.placa && unidadesCatalogo.has(p.placa) && <span className="insignia" title="Misma placa en el catálogo: precio y datos sincronizados"><Ico i={FileText} /> En el catálogo</span>}
                  </div>
                  {estado === 'disponible' && dias >= DIAS_RECORDAR && <span className="recordatorio">⏰ Tiene {dias} días: conviene volver a subirla para que aparezca arriba en Marketplace.</span>}
                </div>
                {!p.seleccion && <p className="ayuda">Guardada con una versión anterior: ábrela y cambia algo para que se mantenga al día.</p>}
                <div className="fila">
                  <Copiar texto={conNegritas(p.titulo, leerModoNegrita(), protegidasDe(p.vehiculo))} etiqueta="Copiar título" />
                  <Copiar texto={conNegritas(p.descripcion, leerModoNegrita(), [], 'descripcion')} etiqueta="Copiar descripción" />
                  {p.etiquetas.length > 0 && <Copiar texto={p.etiquetas.join(', ')} etiqueta="Copiar etiquetas" />}
                </div>
                <div className="fila">
                  <button type="button" className="boton secundario" onClick={() => abrir(original)}>Abrir y editar</button>
                  <button type="button" className="boton secundario" title="Crea una publicación nueva con estos mismos datos" onClick={() => duplicar(original)}>Duplicar</button>
                  <select className="estado-select" value={estado} aria-label="Estado de la venta" onChange={(e) => cambiarEstado(p.id, e.target.value as EstadoVenta)}>
                    {ESTADOS.map((e) => <option key={e.id} value={e.id}>{e.icono} {e.nombre}</option>)}
                  </select>
                  <button type="button" className="icono" title="Eliminar" aria-label={`Eliminar ${p.titulo}`} onClick={() => borrar(p.id)}><Ico i={Trash2} /></button>
                </div>
              </li>
            )
          })}
        </ul>
      </section>

      <section className="tarjeta" aria-labelledby="t-placas">
        <h2 id="t-placas">Placas consultadas</h2>
        <p className="ayuda">Cada placa consultada en el SRI queda aquí con sus datos, para usarla otra vez sin volver a consultar.</p>
        <label className="casilla casilla-consultas">
          <input type="checkbox" checked={guardarConsultas} onChange={(e) => { ponerGuardaConsultas(e.target.checked); setGuardarConsultas(e.target.checked) }} />
          <span>Guardar también todas las placas que consulto en «Consulta de placas» y en el catálogo{guardarConsultas ? ' (activado)' : ' (desactivado: solo se guardan las que uso aquí)'}</span>
        </label>
        {!placas.length && <p className="vacio">Aún no has consultado placas.</p>}
        {placas.length > 3 && (
          <div className="buscador">
            <input type="search" value={consultaPlacas} onChange={(e) => setConsultaPlacas(e.target.value)} placeholder="Buscar placa o vehículo" aria-label="Buscar placas" />
          </div>
        )}
        {placas.length > 0 && !placasVisibles.length && <p className="vacio">Ninguna placa coincide.</p>}
        <ul className="historial">
          {placasVisibles.map((p) => (
            <li key={p.placa} className="tarjeta">
              <div className="cabecera-historial">
                <strong><span className="chapa">{p.placa}</span> {p.resumen || <em className="vacio">Sin datos</em>}</strong>
                <small title={fechaHora(p.fecha)}>Consultada {haceCuanto(p.fecha)}</small>
              </div>
              {p.sinRespuesta && <p className="aviso">Sin respuesta: {p.sinRespuesta}</p>}
              {p.resultado.avisos.map((a) => <p key={a} className="aviso">{a}</p>)}
              <div className="fila">
                <button type="button" className="boton secundario" onClick={() => usarPlaca(p)}>{p.sinRespuesta ? 'Corregir o volver a consultar' : 'Crear publicación con esta placa'}</button>
                <button type="button" className="icono" title="Eliminar" aria-label={`Eliminar la placa ${p.placa}`} onClick={() => borrarPlaca(p.placa)}><Ico i={Trash2} /></button>
              </div>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
