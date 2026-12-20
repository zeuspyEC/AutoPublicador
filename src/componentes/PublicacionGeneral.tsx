// Pestaña «General» de AutoPublicador: una sola publicación para Facebook con TODOS los vehículos disponibles del catálogo
// (feria de carros, la de siempre, o feria de motos: nunca mezcladas), sus fotos principales (tal cual o con precio y teléfono en el marco de Tu Primer Carro) y la
// respuesta por WhatsApp a un cliente según su presupuesto. Entran solos los disponibles con precio; reservados y
// vendidos no salen. Los datos vienen del mismo catálogo (en este teléfono o en el servidor del negocio).
import { useMemo, useState } from 'react'
import { Copiar, SelectorNegritas } from './Copiar'
import { copiar, guardarTexto, leerTexto, useModoNegrita } from '../servicios/almacen'
import { anotarUso } from '../servicios/uso'
import { conNegritas, miles } from '../dominio/formato'
import { CLASES_FERIA, deClase, feria, respuestaCliente, type ClaseFeria, type TipoBuscado } from '../dominio/plantillas'
import { formatearTelefono, normalizarTelefono, telefonoValido } from '../dominio/telefono'
import { VEHICULO_VACIO, type Ajustes, type Perfil } from '../dominio/tipos'
import { itemFeria, nombreCorto, type Unidad } from '../catalogo/inventario'
import { paraMiPdf, useFotosFuera } from '../catalogo/miSeleccion'
import type { Foto } from '../catalogo/repositorio'
import { tarjetaVehiculo } from '../catalogo/tarjeta'
import { entregarArchivo } from '../catalogo/pdf'

interface Props { unidades: Unidad[]; fotos: Record<string, Foto[]>; perfil: Perfil | null; ajustes: Ajustes }

const TIPOS: { id: TipoBuscado; nombre: string }[] = [{ id: 'todos', nombre: 'Cualquiera' }, { id: 'carro', nombre: 'Carro' }, { id: 'camioneta', nombre: 'Camioneta' }, { id: 'moto', nombre: 'Moto' }]
const nombreArchivo = (i: number, u: Unidad, ext: string, prefijo: string) => `${prefijo}${String(i + 1).padStart(2, '0')}-${nombreCorto(u).replace(/[^\p{L}\p{N}]+/gu, '-')}.${ext}`

/**
 * Comparte varias imágenes juntas (menú del celular, para subirlas en una sola publicación) o, si el navegador no puede,
 * las entrega una por una con entregarArchivo() del catálogo (descarga, o la app instalada si la hay).
 */
async function entregar(archivos: File[]): Promise<'compartidas' | 'descargadas' | 'cancelado'> {
  if (navigator.canShare?.({ files: archivos })) {
    try { await navigator.share({ files: archivos }); return 'compartidas' } catch (e) { if ((e as Error).name === 'AbortError') return 'cancelado'; throw e }
  }
  for (const a of archivos) await entregarArchivo(a, a.name, false, a.type)
  return 'descargadas'
}

const CLAVE_CLASE = 'ap.general.clase'
const NOMBRE_CLASE: Record<ClaseFeria, string> = { carros: 'Carros', motos: 'Motos' }

export function PublicacionGeneral({ unidades, fotos, perfil, ajustes }: Props) {
  // Carros por defecto (lo que más se vende); la elección se recuerda en este teléfono
  const [clase, setClaseEstado] = useState<ClaseFeria>(() => (leerTexto(CLAVE_CLASE) === 'motos' ? 'motos' : 'carros'))
  const setClase = (c: ClaseFeria) => { setClaseEstado(c); guardarTexto(CLAVE_CLASE, c) }
  // Disponibles con precio de la clase elegida, de menor a mayor (el mismo orden de la lista de la publicación)
  const todos = useMemo(() => unidades.filter((u) => u.estado === 'disponible' && u.precio > 0).sort((a, b) => a.precio - b.precio).map((u) => { const it = itemFeria(u); return { u, it, tipo: it.tipo } }), [unidades])
  const cuenta = (c: ClaseFeria) => deClase(todos, c).length
  const disponibles = useMemo(() => deClase(todos, clase).map((x) => x.u), [todos, clase])
  const items = useMemo(() => disponibles.map(itemFeria), [disponibles])
  // La respuesta a un cliente busca en todo el inventario disponible (carros y motos)
  const itemsTodos = useMemo(() => todos.map((x) => x.it), [todos])
  const recibeCambio = VEHICULO_VACIO.recibeCambio
  const f = useMemo(() => (perfil ? feria({ items, perfil, beneficios: ajustes.beneficios, ubicacion: ajustes.ubicacion, recibeCambio }) : null), [items, perfil, ajustes, recibeCambio])
  const [modo, setModo] = useModoNegrita()
  const [descId, setDescId] = useState('feria-completa')
  const [estadoFotos, setEstadoFotos] = useState('')
  const [hechas, setHechas] = useState<{ nombre: string; url: string }[]>([])
  const fuera = useFotosFuera()
  const [presupuesto, setPresupuesto] = useState('')
  const [tipo, setTipo] = useState<TipoBuscado>('todos')
  const [cliente, setCliente] = useState('')
  const [numeroCliente, setNumeroCliente] = useState('')

  if (!perfil) return <section className="tarjeta"><h2>Publicación general</h2><p className="aviso">Escribe tu nombre y teléfono en Ajustes para armar la publicación general.</p></section>
  const selectorClase = (
    <div className="pestanas clase-feria" role="radiogroup" aria-label="Publicación de">
      {CLASES_FERIA.map((c) => <button key={c} type="button" role="radio" aria-checked={clase === c} className={`pestana ${clase === c ? 'activa' : ''}`} onClick={() => setClase(c)}>{NOMBRE_CLASE[c]} ({cuenta(c)})</button>)}
    </div>
  )
  if (!f || !disponibles.length) {
    return (
      <section className="tarjeta">
        <h2>Publicación general</h2>
        {todos.length > 0 && selectorClase}
        <p className="vacio">{todos.length ? `No hay ${clase} disponibles con precio en el catálogo.` : 'Todavía no hay vehículos disponibles con precio en el catálogo.'} Agrégalos en el <a href="catalogo/">Catálogo</a> (placa → precio) y aparecen aquí solos.</p>
      </section>
    )
  }
  const d = f.descripciones.find((x) => x.id === descId) ?? f.descripciones[0]
  const palabra = clase === 'motos' ? (disponibles.length === 1 ? 'moto disponible' : 'motos disponibles') : disponibles.length === 1 ? 'vehículo disponible' : 'vehículos disponibles'
  // Las negritas se arman al copiar, no al dibujar
  const paraPegar = (t: string, tipoTexto: 'titulo' | 'descripcion') => () => copiar(conNegritas(t, modo, [], tipoTexto))
  // La foto principal de cada uno (la versión para Marketplace si está lista), en el orden de la lista
  const principales = disponibles.map((u) => {
    const x = paraMiPdf(u.placa, fotos[u.placa] ?? [], fuera)[0]
    return x && { u, url: x.procesada?.estado === 'lista' ? x.procesada.url : x.url }
  }).filter((x): x is { u: Unidad; url: string } => !!x)
  const trabajando = estadoFotos.startsWith('Preparando')

  async function fotosPrincipales(conMarco: boolean) {
    hechas.forEach((h) => URL.revokeObjectURL(h.url)); setHechas([])
    const telefono = formatearTelefono(perfil!.telefono, perfil!.estiloTelefono)
    try {
      const archivos: File[] = []
      for (const [i, p] of principales.entries()) {
        setEstadoFotos(`Preparando ${i + 1} de ${principales.length}…`)
        const resp = await fetch(p.url)
        if (!resp.ok) throw new Error(`la foto de ${nombreCorto(p.u)} no llegó (${resp.status})`)
        const foto = await resp.blob()
        if (!conMarco) {
          const ext = foto.type === 'image/png' ? 'png' : foto.type === 'image/webp' ? 'webp' : 'jpg'
          archivos.push(new File([foto], nombreArchivo(i, p.u, ext, 'feria-'), { type: foto.type || 'image/jpeg' }))
          continue
        }
        const it = itemFeria(p.u), km = +String(p.u.kilometraje).replace(/\D/g, '')
        const b = await tarjetaVehiculo({
          foto, nombre: `${it.nombre} ${it.motor.replace(/\s+L$/i, 'L')}`.trim(), anio: it.anio,
          detalles: [km > 0 ? `${miles(km)} km` : '', p.u.transmision],
          precio: `$${miles(p.u.precio)}`, precioAnterior: (p.u.precioAnterior ?? 0) > p.u.precio ? `$${miles(p.u.precioAnterior!)}` : undefined,
          negociable: p.u.negociable, telefono, ubicacion: ajustes.ubicacion,
        })
        archivos.push(new File([b], nombreArchivo(i, p.u, 'jpg', 'precio-'), { type: 'image/jpeg' }))
      }
      if (conMarco) setHechas(archivos.map((a) => ({ nombre: a.name, url: URL.createObjectURL(a) })))
      setEstadoFotos('')
      const r = await entregar(archivos)
      setEstadoFotos(r === 'cancelado' ? '' : `Listo: ${archivos.length} ${conMarco ? 'fotos con precio' : 'fotos'} ${r}.`)
      if (r !== 'cancelado') anotarUso('autopublicador', 'lista-compartida', { valor: archivos.length, detalle: { que: conMarco ? 'fotos-precio' : 'fotos-feria' } })
    } catch (e) { setEstadoFotos(`No se pudieron preparar las fotos: ${(e as Error).message}`) }
  }

  // Respuesta a un cliente según su presupuesto
  const r = respuestaCliente({ items: itemsTodos, perfil, ubicacion: ajustes.ubicacion, recibeCambio }, { presupuesto: +presupuesto.replace(/\D/g, '') || 0, tipo, nombre: cliente })
  const chat = telefonoValido(numeroCliente) ? `https://wa.me/593${normalizarTelefono(numeroCliente).slice(1)}?text=${encodeURIComponent(r.texto)}` : `https://wa.me/?text=${encodeURIComponent(r.texto)}`

  return (
    <>
      <section className="tarjeta feria" aria-labelledby="t-feria">
        <h2 id="t-feria">Publicación general · Feria de {clase === 'motos' ? 'motos' : 'vehículos'}</h2>
        {selectorClase}
        <p className="ayuda"><strong>{disponibles.length} {palabra}</strong> del catálogo entran solos, de menor a mayor precio (los reservados y vendidos no salen). El cliente ve la lista con precios y te escribe por el catálogo completo.</p>
        <SelectorNegritas modo={modo} alCambiar={setModo} />
        <h3>Títulos</h3>
        <ol className="lista-titulos feria-titulos">
          {f.titulos.map((t) => (
            <li key={t.id}>
              <span className="tipo-titulo">{t.nombre}</span>
              <p className="texto-titulo">{t.texto}</p>
              <div className="fila"><span className="largo">{[...t.texto].length}/100</span><Copiar accion={paraPegar(t.texto, 'titulo')} alCopiar={() => anotarUso('autopublicador', 'texto-copiado', { detalle: { que: 'titulo-feria', id: t.id, negritas: modo } })} /></div>
            </li>
          ))}
        </ol>
        <h3>Descripción</h3>
        <div className="pestanas" role="tablist">
          {f.descripciones.map((x) => <button key={x.id} type="button" role="tab" aria-selected={x === d} className={`pestana ${x === d ? 'activa' : ''}`} onClick={() => setDescId(x.id)}>{x.nombre}</button>)}
        </div>
        <pre className="texto-feria" aria-label={`Descripción ${d.nombre}`}>{d.texto}</pre>
        <div className="fila">
          <Copiar accion={paraPegar(d.texto, 'descripcion')} etiqueta="Copiar descripción" principal alCopiar={() => anotarUso('autopublicador', 'texto-copiado', { valor: disponibles.length, detalle: { que: 'descripcion-feria', negritas: modo } })} />
        </div>

        <h3>Fotos para la publicación</h3>
        <p className="ayuda">La foto principal de cada vehículo, en el orden de la lista. «Con precio» la pone entera en el marco de Tu Primer Carro, con el precio, el modelo, el año y tu número para más información.</p>
        {principales.length > 0 ? (
          <div className="fila">
            <button type="button" className="boton principal" disabled={trabajando} onClick={() => void fotosPrincipales(true)}>{trabajando ? estadoFotos : `Fotos con precio (${principales.length})`}</button>
            <button type="button" className="boton secundario" disabled={trabajando} onClick={() => void fotosPrincipales(false)}>Fotos sin marco ({principales.length})</button>
          </div>
        ) : <p className="aviso">Ningún vehículo disponible tiene fotos: agrégalas en el <a href="catalogo/">Catálogo</a>.</p>}
        {principales.length > 0 && principales.length < disponibles.length && <p className="ayuda">{disponibles.length - principales.length} sin foto: agrégalas en el <a href="catalogo/">Catálogo</a> para que salgan.</p>}
        {estadoFotos && !trabajando && <p className="aviso" role="status">{estadoFotos}</p>}
        {hechas.length > 0 && (
          <ul className="fotos-precio" aria-label="Fotos con precio preparadas">
            {hechas.map((h) => <li key={h.nombre}><a href={h.url} download={h.nombre}><img src={h.url} alt={h.nombre} /></a></li>)}
          </ul>
        )}
      </section>

      <section className="tarjeta responder-cliente" aria-labelledby="t-cliente">
        <h2 id="t-cliente">Responder a un cliente</h2>
        <p className="ayuda">Cuando te escribe con su presupuesto, arma el mensaje con los vehículos disponibles que le alcanzan (y los que pasan poco).</p>
        <div className="campos-cliente">
          <label>Presupuesto ($)<input inputMode="numeric" value={presupuesto} placeholder="Ej.: 5000" onChange={(e) => setPresupuesto(e.target.value)} /></label>
          <label>Nombre del cliente (opcional)<input value={cliente} onChange={(e) => setCliente(e.target.value)} /></label>
          <label>Su WhatsApp (opcional)<input inputMode="tel" value={numeroCliente} placeholder="09…" onChange={(e) => setNumeroCliente(e.target.value)} /></label>
        </div>
        <div className="pestanas" role="radiogroup" aria-label="Qué busca">
          {TIPOS.map((x) => <button key={x.id} type="button" role="radio" aria-checked={tipo === x.id} className={`pestana ${tipo === x.id ? 'activa' : ''}`} onClick={() => setTipo(x.id)}>{x.nombre}</button>)}
        </div>
        <pre className="texto-feria" aria-label="Mensaje para el cliente">{r.texto}</pre>
        <div className="fila">
          <Copiar texto={r.texto} etiqueta="Copiar mensaje" principal alCopiar={() => anotarUso('autopublicador', 'texto-copiado', { valor: r.dentro.length + r.arriba.length + r.cercanos.length, detalle: { que: 'respuesta-cliente', tipo } })} />
          <a className="boton secundario" href={chat} target="_blank" rel="noreferrer">{telefonoValido(numeroCliente) ? 'Abrir su chat de WhatsApp' : 'Enviar por WhatsApp'}</a>
        </div>
      </section>
    </>
  )
}
