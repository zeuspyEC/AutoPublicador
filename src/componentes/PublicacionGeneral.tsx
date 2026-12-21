// Pestaña «General» de AutoPublicador: una sola publicación para Facebook con TODOS los vehículos disponibles del catálogo
// (feria de carros, la de siempre, o feria de motos: nunca mezcladas) y sus fotos principales, con precio y teléfono en
// el marco de Tu Primer Carro o tal cual. Entran solos los disponibles con precio; reservados y vendidos no salen. Los
// datos vienen del mismo catálogo (en este teléfono o en el servidor del negocio).
//
// Las fotos con precio las prepara src/catalogo/fotosConPrecio.ts (en segundo plano desde que se abre la app, y las sube
// al servidor del negocio para Órbita); esta pestaña muestra, descarga y comparte las de la clase elegida.
import { useMemo, useState } from 'react'
import { Copiar, SelectorNegritas } from './Copiar'
import { copiar, guardarTexto, leerTexto, useModoNegrita } from '../servicios/almacen'
import { anotarUso } from '../servicios/uso'
import { conNegritas } from '../dominio/formato'
import { CLASES_FERIA, deClase, feria, type ClaseFeria } from '../dominio/plantillas'
import { VEHICULO_VACIO, type Ajustes, type Perfil } from '../dominio/tipos'
import { itemFeria, nombreCorto, type Unidad } from '../catalogo/inventario'
import { entregarArchivo } from '../catalogo/pdf'
import { traerFoto } from '../catalogo/FotoServidor'
import { fechaHace } from '../catalogo/Datos'
import type { FotosConPrecio } from '../catalogo/fotosConPrecio'

interface Props { unidades: Unidad[]; perfil: Perfil | null; ajustes: Ajustes; conPrecio: FotosConPrecio }

const CLAVE_CLASE = 'ap.general.clase'
const NOMBRE_CLASE: Record<ClaseFeria, string> = { carros: 'Carros', motos: 'Motos' }
const nombreArchivo = (i: number, u: Unidad, prefijo: string) => `${prefijo}${String(i + 1).padStart(2, '0')}-${nombreCorto(u).replace(/[^\p{L}\p{N}]+/gu, '-')}.jpg`

// ── Todas las fotos en UN archivo .zip (v0.43.1, pedido del dueño) ── Una por una, la app instalada abría «Compartir la
// imagen» 27 veces y saturaba el celular. Un .zip sin compresión basta: las fotos JPEG ya vienen comprimidas, así que solo
// se juntan (con su CRC-32, como pide el formato). Solo se usa aquí: el PDF y lo demás siguen como estaban.
const TABLA_CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
function crc32(b: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < b.length; i++) c = TABLA_CRC[(c ^ b[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** .zip «guardado» (sin compresión) con los archivos en el orden dado; nombres en UTF-8. */
async function crearZip(archivos: { nombre: string; blob: Blob }[], fecha = new Date()): Promise<Blob> {
  const hora = (fecha.getHours() << 11) | (fecha.getMinutes() << 5) | (fecha.getSeconds() >> 1)
  const dia = ((fecha.getFullYear() - 1980) << 9) | ((fecha.getMonth() + 1) << 5) | fecha.getDate()
  const partes: BlobPart[] = [], central: Uint8Array<ArrayBuffer>[] = []
  let desplazamiento = 0
  for (const a of archivos) {
    const datos = new Uint8Array(await a.blob.arrayBuffer())
    const nombre = new TextEncoder().encode(a.nombre)
    const crc = crc32(datos)
    const local = new DataView(new ArrayBuffer(30))
    ;[[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, hora, 2], [12, dia, 2], [14, crc, 4], [18, datos.length, 4], [22, datos.length, 4], [26, nombre.length, 2], [28, 0, 2]]
      .forEach(([o, v, n]) => (n === 4 ? local.setUint32(o, v, true) : local.setUint16(o, v, true)))
    const cd = new DataView(new ArrayBuffer(46))
    ;[[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, hora, 2], [14, dia, 2], [16, crc, 4], [20, datos.length, 4], [24, datos.length, 4], [28, nombre.length, 2], [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, desplazamiento, 4]]
      .forEach(([o, v, n]) => (n === 4 ? cd.setUint32(o, v, true) : cd.setUint16(o, v, true)))
    partes.push(local.buffer, nombre, datos)
    central.push(new Uint8Array(cd.buffer), nombre)
    desplazamiento += 30 + nombre.length + datos.length
  }
  const largoCentral = central.reduce((t, x) => t + x.length, 0)
  const fin = new DataView(new ArrayBuffer(22))
  ;[[0, 0x06054b50, 4], [4, 0, 2], [6, 0, 2], [8, archivos.length, 2], [10, archivos.length, 2], [12, largoCentral, 4], [16, desplazamiento, 4], [20, 0, 2]]
    .forEach(([o, v, n]) => (n === 4 ? fin.setUint32(o, v, true) : fin.setUint16(o, v, true)))
  return new Blob([...partes, ...central, fin.buffer], { type: 'application/zip' })
}

/** Junta las fotos en un .zip y lo entrega con entregarArchivo() del catálogo: en el navegador se descarga directo; en la
 *  app instalada se abre su menú UNA vez (no puede guardar sin preguntar). Dice cómo terminó. */
async function descargarZip(archivos: { nombre: string; blob: Blob }[], nombreZip: string): Promise<string> {
  const r = await entregarArchivo(await crearZip(archivos), nombreZip, false, 'application/zip')
  const cuantas = `${archivos.length} ${archivos.length === 1 ? 'foto' : 'fotos'}`
  return r === 'app' ? `Listo: ${cuantas} en un solo archivo (${nombreZip}). Elige dónde guardarlo (por ejemplo, Archivos) y luego extráelo.`
    : `Listo: ${cuantas} en un solo archivo (${nombreZip}), en Descargas. Ábrelo y toca «Extraer» para tenerlas sueltas.`
}

export function PublicacionGeneral({ unidades, perfil, ajustes, conPrecio }: Props) {
  // Carros por defecto (lo que más se vende); la elección se recuerda en este teléfono
  const [clase, setClaseEstado] = useState<ClaseFeria>(() => (leerTexto(CLAVE_CLASE) === 'motos' ? 'motos' : 'carros'))
  const setClase = (c: ClaseFeria) => { setClaseEstado(c); guardarTexto(CLAVE_CLASE, c) }
  // Disponibles con precio de la clase elegida, de menor a mayor (el mismo orden de la lista de la publicación)
  const todos = useMemo(() => unidades.filter((u) => u.estado === 'disponible' && u.precio > 0).sort((a, b) => a.precio - b.precio).map((u) => { const it = itemFeria(u); return { u, it, tipo: it.tipo } }), [unidades])
  const cuenta = (c: ClaseFeria) => deClase(todos, c).length
  const disponibles = useMemo(() => deClase(todos, clase).map((x) => x.u), [todos, clase])
  const items = useMemo(() => disponibles.map(itemFeria), [disponibles])
  const recibeCambio = VEHICULO_VACIO.recibeCambio
  const f = useMemo(() => (perfil ? feria({ items, perfil, beneficios: ajustes.beneficios, ubicacion: ajustes.ubicacion, recibeCambio }) : null), [items, perfil, ajustes, recibeCambio])
  const [modo, setModo] = useModoNegrita()
  const [descId, setDescId] = useState('feria-completa')
  const [aviso, setAviso] = useState('')
  const [trabajando, setTrabajando] = useState('')
  // Las fotos con precio las prepara la app para todos los disponibles (también en segundo plano, y las sube al servidor
  // del negocio: src/catalogo/fotosConPrecio.ts); aquí se muestran las de la clase elegida, en el orden de la lista
  const fuentes = useMemo(() => {
    const deEsta = new Set(disponibles.map((u) => u.placa))
    return conPrecio.fuentes.filter((x) => deEsta.has(x.u.placa)).map((x, i) => ({ ...x, i }))
  }, [conPrecio.fuentes, disponibles])
  const { listas } = conPrecio
  const fallidas = fuentes.filter((x) => conPrecio.fallidas.includes(x.clave)).map((x) => nombreCorto(x.u))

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

  const hechas = fuentes.flatMap((x) => { const l = listas.get(x.clave); return l ? [{ x, ...l, nombre: nombreArchivo(x.i, x.u, 'precio-') }] : [] })
  const completas = hechas.length + fallidas.length >= fuentes.length
  const archivos = () => hechas.map((h) => new File([h.blob], h.nombre, { type: 'image/jpeg' }))
  const puedeCompartir = hechas.length > 0 && !!navigator.canShare?.({ files: archivos().slice(0, 1) })

  async function bajarConPrecio() {
    setAviso('')
    setAviso(await descargarZip(hechas, `fotos-con-precio-${clase}-${fechaHace(0)}.zip`))
    anotarUso('autopublicador', 'lista-compartida', { valor: hechas.length, detalle: { que: 'fotos-precio', entrega: 'zip' } })
  }
  async function compartirConPrecio() {
    setAviso('')
    try {
      await navigator.share({ files: archivos() })
      setAviso(`Listo: ${hechas.length} fotos con precio compartidas.`)
      anotarUso('autopublicador', 'lista-compartida', { valor: hechas.length, detalle: { que: 'fotos-precio', entrega: 'compartir' } })
    } catch (e) { if ((e as Error).name !== 'AbortError') setAviso(`No se pudieron compartir: ${(e as Error).message}. Usa «Descargar».`) }
  }
  async function bajarSinMarco() {
    setAviso('')
    let n = 0
    setTrabajando(`Preparando 0 de ${fuentes.length}…`)
    // Las fotos originales, varias a la vez (los turnos de FotoServidor), en el orden de la lista
    const res = await Promise.all(fuentes.map((x) => traerFoto(x.url, 0).then((b) => { setTrabajando(`Preparando ${++n} de ${fuentes.length}…`); return b }, () => null)))
    const bajadas = res.flatMap((b, k) => (b ? [{ nombre: nombreArchivo(k, fuentes[k].u, 'feria-'), blob: b }] : []))
    const fallas = res.flatMap((b, k) => (b ? [] : [nombreCorto(fuentes[k].u)]))
    setTrabajando('')
    const listo = bajadas.length ? await descargarZip(bajadas, `fotos-sin-marco-${clase}-${fechaHace(0)}.zip`) : 'No llegó ninguna foto.'
    setAviso(`${listo}${fallas.length ? ` No llegaron: ${fallas.join(', ')} (vuelve a intentarlo en un momento).` : ''}`)
    anotarUso('autopublicador', 'lista-compartida', { valor: bajadas.length, detalle: { que: 'fotos-feria', entrega: 'zip' } })
  }

  return (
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

      <h3>Fotos con precio</h3>
      <p className="ayuda">La foto principal de cada vehículo en el marco de Tu Primer Carro, con el precio, el modelo, el año y tu número. Se preparan solas y quedan guardadas: la próxima vez solo se rehacen las que cambiaron. Se descargan todas juntas en un solo archivo .zip; para una sola, tócala.</p>
      {fuentes.length === 0 ? <p className="aviso">Ningún vehículo disponible tiene fotos: agrégalas en el <a href="catalogo/">Catálogo</a>.</p> : (
        <>
          <p className="ayuda estado-fotos-precio" role="status">{completas ? `${hechas.length} de ${fuentes.length} listas.` : `Preparando: ${hechas.length} de ${fuentes.length} listas…`}{fallidas.length > 0 && ` No llegaron: ${fallidas.join(', ')}.`}</p>
          <div className="fila">
            <button type="button" className="boton principal" disabled={!completas || !hechas.length} onClick={() => void bajarConPrecio()}>{completas ? `Descargar las ${hechas.length} fotos con precio (.zip)` : `Preparando ${hechas.length} de ${fuentes.length}…`}</button>
            {puedeCompartir && completas && <button type="button" className="boton secundario" onClick={() => void compartirConPrecio()}>Compartir</button>}
            {completas && fallidas.length > 0 && <button type="button" className="boton secundario" onClick={conPrecio.reintentar}>Reintentar las que faltan ({fallidas.length})</button>}
          </div>
          {hechas.length > 0 && (
            <ul className="fotos-precio" aria-label="Fotos con precio">
              {hechas.map((h) => <li key={h.x.clave}><a href={h.url} download={h.nombre}><img src={h.url} alt={h.nombre} decoding="async" /></a></li>)}
            </ul>
          )}
          <div className="fila">
            <button type="button" className="boton secundario" disabled={!!trabajando} onClick={() => void bajarSinMarco()}>{trabajando || `Descargar las ${fuentes.length} fotos sin marco (.zip)`}</button>
          </div>
        </>
      )}
      {fuentes.length > 0 && fuentes.length < disponibles.length && <p className="ayuda">{disponibles.length - fuentes.length} sin foto: agrégalas en el <a href="catalogo/">Catálogo</a> para que salgan.</p>}
      {aviso && <p className="aviso" role="status">{aviso}</p>}
    </section>
  )
}
