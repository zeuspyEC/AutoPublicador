// Hojas A4 del catálogo (portada, índice y una ficha por vehículo). Lo que se ve aquí es EXACTAMENTE lo que sale en el
// PDF: pdf.ts dibuja estas mismas hojas. Medidas fijas de 794 × 1123 px (A4 a 96 ppp).
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { nivelDeVerificacion } from '../placas/informe'
import { dinero, precio } from '../dominio/formato'
import { SRI_PAGINA } from '../servicios/placa'
import { cuentasDe, esMoto, fichaDe, FILAS_PORTADA, fuentesDe, listaFuentes, razonesDe, type Unidad } from './inventario'
import { LOGO, whatsappCon, type Contacto } from './marca'
import { fotoAlTamano } from './objetos'
import { CALIDAD } from './pdf'

export interface Comun { contacto: Contacto; fecha: string; ventajas: string[] }

const Icono = {
  telefono: <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M6.6 10.8a15.1 15.1 0 0 0 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1A17 17 0 0 1 3 4c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1l-2.3 2.2Z" /></svg>,
  lugar: <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2a7 7 0 0 0-7 7c0 5.2 7 13 7 13s7-7.8 7-13a7 7 0 0 0-7-7Zm0 9.5A2.5 2.5 0 1 1 12 6.5a2.5 2.5 0 0 1 0 5Z" /></svg>,
  reloj: <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20Zm1 10.4 3.5 2.1-.8 1.3L11 13V7h2v5.4Z" /></svg>,
  check: <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="m9.5 16.2-4.2-4.2-1.4 1.4 5.6 5.6 11-11-1.4-1.4z" /></svg>,
  escudo: <svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2 4 5v6c0 5 3.4 9.7 8 11 4.6-1.3 8-6 8-11V5l-8-3Zm-1.3 14.2-3.5-3.5 1.4-1.4 2.1 2.1 4.9-4.9 1.4 1.4-6.3 6.3Z" /></svg>,
}

function Hoja({ clase, n, total, contacto, fecha, children, sinPie, mensaje }: { clase: string; n: number; total: number; contacto: Contacto; fecha: string; children: ReactNode; sinPie?: boolean; mensaje?: string }) {
  return (
    <section className={`hoja ${clase}`} aria-label={`Hoja ${n} de ${total}`}>
      <img className="h-agua" src={LOGO} alt="" aria-hidden="true" />
      {children}
      {!sinPie && <footer className="h-pie">
        <div className="h-pie-contacto">
          {contacto.telefono && (
            <span className="h-pie-tel" data-enlace={whatsappCon(contacto, mensaje)}>{Icono.telefono}<span><small>{mensaje ? 'Escríbeme por este vehículo' : 'WhatsApp y llamadas'}</small>{contacto.telefono}</span></span>
          )}
          {(contacto.ubicacion || contacto.telefono) && (
            <span className="h-pie-cita">{Icono.lugar}<span>{contacto.ubicacion && <b>{contacto.ubicacion}</b>}{contacto.telefono && <small>Agenda tu visita por WhatsApp</small>}</span></span>
          )}
        </div>
        <div className="h-pie-pagina"><strong>{contacto.negocio}</strong><span>{fecha} · Hoja {n} de {total}</span></div>
      </footer>}
    </section>
  )
}

/** Mensaje que el cliente ya tiene escrito al tocar el WhatsApp de una ficha: el vendedor sabe qué vehículo le interesa
 * y que vino por SU catálogo (la dirección del patio no sale en el PDF: se da por WhatsApp al agendar la visita). */
export function mensajeVehiculo(u: Unidad, numero: number): string {
  const f = fichaDe(u)
  const nombre = [f.marca, f.modelo, f.anio].filter(Boolean).join(' ')
  return `Hola, vi en el catálogo el vehículo ${String(numero).padStart(2, '0')}${nombre ? `, ${nombre}` : ''} (placa ${u.placa}), y me interesa. ¿Cuándo puedo ir a verlo?`
}

export const mensajePortada = (para: string) => `Hola${para ? `, soy ${para}` : ''}. Vi el catálogo que me enviaste y me interesa un vehículo.`

/**
 * Foto de una hoja del PDF. Mide su recuadro en la hoja (tamaño real, sin la escala de la vista previa) y pide al servidor
 * la foto con el lado corto = 2 × el lado mayor del recuadro: los mismos píxeles que se dibujan en el PDF (al doble),
 * así que al hacer zoom no hay diferencia, pero se bajan 2 a 4 veces menos datos por internet. Si la foto no llega (el
 * servidor reiniciándose, sin señal un momento) se vuelve a pedir sola hasta 3 veces (a los 2, 4 y 8 s).
 */
function FotoHoja({ src, alt }: { src: string; alt: string }) {
  const ref = useRef<HTMLImageElement>(null)
  const [lado, setLado] = useState(0)
  const [intento, setIntento] = useState(0)
  useLayoutEffect(() => {
    const caja = ref.current?.parentElement
    if (caja) setLado(Math.max(caja.offsetWidth, caja.offsetHeight) * CALIDAD.escala)
  }, [])
  useEffect(() => { setIntento(0) }, [src])
  const url = lado ? fotoAlTamano(src, lado) : ''
  const final = url && intento ? `${url}${url.includes('?') ? '&' : '?'}reintento=${intento}` : url
  return (
    <img ref={ref} src={final || undefined} crossOrigin="anonymous" alt={alt}
      onError={() => { if (intento < 3) window.setTimeout(() => setIntento((x) => Math.min(3, x + 1)), 2000 * 2 ** intento) }} />
  )
}

function Chapa({ placa, grande }: { placa: string; grande?: boolean }) {
  return <span className={`h-chapa${grande ? ' grande' : ''}`}><small>ECUADOR</small>{placa}</span>
}

/** Tamaños del título de la portada, del normal al más chico (para nombres de cliente largos). */
const TITULO_PORTADA = [58, 50, 44, 38, 33]

export function Portada({ unidades, indice, para, comun, total }: { unidades: Unidad[]; indice: number[]; para: string; comun: Comun; total: number }) {
  const precios = unidades.map((u) => u.precio)
  const { contacto } = comun
  const soloMotos = unidades.length > 0 && unidades.every((u) => esMoto(u))
  const fuentes = [...new Set(unidades.flatMap(fuentesDe))].sort((a, b) => ['SRI', 'ATM', 'AMT'].indexOf(a) - ['SRI', 'ATM', 'AMT'].indexOf(b))
  // La portada es una hoja A4 de alto fijo: escribir el nombre del cliente no debe mover nada más. Se mide en la hoja
  // real (también cuando cargan las letras): el título se achica hasta caber en la cabecera, y si la banda de contacto
  // se saliera de la hoja, primero se quita el párrafo de la nota y luego las ventajas.
  const [, setLetras] = useState(0)
  const hoja = useRef<HTMLHeadingElement>(null)
  const firma = JSON.stringify([para, contacto, comun.ventajas, indice, total])
  // El ajuste va atado a lo que se midió: si cambia el cliente o los datos, se vuelve a medir desde el tamaño normal
  const [ajuste, setAjuste] = useState({ firma, letra: 0, recorte: 0 })
  const { letra, recorte } = ajuste.firma === firma ? ajuste : { letra: 0, recorte: 0 }
  const setLetra = () => setAjuste({ firma, letra: letra + 1, recorte })
  const setRecorte = () => setAjuste({ firma, letra, recorte: recorte + 1 })
  useEffect(() => { void document.fonts?.ready.then(() => setLetras((x) => x + 1)) }, [])
  useLayoutEffect(() => {
    const s = hoja.current?.closest('.hoja')
    const cabeza = s?.querySelector('.h-portada-cabeza'), titulo = s?.querySelector('.h-portada-titulo'), banda = s?.querySelector('.h-llamada')
    if (!s || !cabeza || !titulo || !banda) return
    if (titulo.getBoundingClientRect().bottom > cabeza.getBoundingClientRect().bottom - 46 && letra < TITULO_PORTADA.length - 1) setLetra()
    else if (banda.getBoundingClientRect().bottom > s.getBoundingClientRect().bottom + 0.5 && recorte < 2) setRecorte()
  })
  return (
    <Hoja clase="h-portada" n={1} total={total} contacto={contacto} fecha={comun.fecha} sinPie>
      <div className="h-portada-cabeza">
        <div className="h-franja" aria-hidden="true" />
        <img className="h-logo-portada" src={LOGO} alt={contacto.negocio} />
        <p className="h-portada-sobre">{soloMotos ? 'Catálogo de motos' : 'Catálogo de vehículos'}</p>
        <h1 className="h-portada-titulo" ref={hoja} style={{ fontSize: TITULO_PORTADA[letra] }}>{para ? <>Selección para<br /><span>{para}</span></> : <>{soloMotos ? 'Motos' : 'Vehículos'}<br /><span>disponibles</span></>}</h1>
      </div>
      <div className="h-cifras">
        <div><strong>{unidades.length}</strong><span>{soloMotos ? (unidades.length === 1 ? 'moto' : 'motos') : unidades.length === 1 ? 'vehículo' : 'vehículos'}</span></div>
        <div><strong>{precio(Math.min(...precios))}</strong><span>desde</span></div>
        <div><strong>{precio(Math.max(...precios))}</strong><span>hasta</span></div>
        <div className="h-cifra-sello">{Icono.escudo}<span>{fuentes.length ? <>Datos verificados<br />en {listaFuentes(fuentes, true)}</> : <>Datos del<br />vendedor</>}</span></div>
      </div>
      <TablaIndice unidades={unidades} indice={indice} />
      {unidades.length > FILAS_PORTADA && <p className="h-sigue">Continúa en la hoja siguiente →</p>}
      <div className="h-portada-nota">
        {comun.ventajas.length > 0 && recorte < 2 && <ul className="h-ventajas">{comun.ventajas.slice(0, 4).map((v) => <li key={v}>{Icono.check}{v}</li>)}</ul>}
        {recorte < 1 && <p>Cada vehículo tiene su ficha con los datos técnicos, los valores pendientes en el SRI y el total para tenerlo al día, consultados en fuentes oficiales: puedes verificarlos con la placa.</p>}
      </div>
      <div className="h-llamada">
        {contacto.telefono && <span className="h-llamada-tel" data-enlace={whatsappCon(contacto, mensajePortada(para))}>{Icono.telefono}<span><small>Agenda tu visita por WhatsApp</small>{contacto.telefono}</span></span>}
        <span className="h-llamada-datos">
          {contacto.ubicacion && <em>{Icono.lugar}{contacto.ubicacion}</em>}
          {contacto.horario && <em>{Icono.reloj}{contacto.horario}</em>}
          <em className="h-llamada-hojas">{total} hojas · {comun.fecha}</em>
        </span>
      </div>
    </Hoja>
  )
}

function TablaIndice({ unidades, indice }: { unidades: Unidad[]; indice: number[] }) {
  return (
    <table className="h-indice">
      <thead><tr><th>N.º</th><th>Vehículo</th><th>Año</th><th>Motor</th><th className="num">Precio</th></tr></thead>
      <tbody>
        {indice.map((i) => {
          const u = unidades[i], f = fichaDe(u)
          const cc = f.datos.find(([k]) => k === 'Cilindraje')?.[1] ?? ''
          return (
            <tr key={u.placa}>
              <td className="h-num">{String(i + 1).padStart(2, '0')}</td>
              <td>{f.marca || f.modelo ? <><strong>{f.marca}</strong> {f.modelo}</> : <>Placa <strong>{u.placa}</strong></>}</td>
              <td>{f.anio}</td>
              <td>{cc}</td>
              <td className="num">{(u.precioAnterior ?? 0) > u.precio && <s>{precio(u.precioAnterior!)}</s>}<strong>{precio(u.precio)}</strong></td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

export function HojaIndice({ unidades, indice, n, total, comun }: { unidades: Unidad[]; indice: number[]; n: number; total: number; comun: Comun }) {
  return (
    <Hoja clase="h-ficha" n={n} total={total} contacto={comun.contacto} fecha={comun.fecha}>
      <Cabecera contacto={comun.contacto} titulo="Índice" subtitulo="Continuación" />
      <div className="h-cuerpo"><TablaIndice unidades={unidades} indice={indice} /></div>
    </Hoja>
  )
}

function Cabecera({ contacto, titulo, subtitulo, placa }: { contacto: Contacto; titulo: string; subtitulo: string; placa?: string }) {
  return (
    <header className="h-cabecera">
      <div className="h-cabecera-logo"><img src={LOGO} alt={contacto.negocio} /></div>
      <div className="h-cabecera-texto"><strong>{titulo}</strong><span>{subtitulo}</span></div>
      {placa && <Chapa placa={placa} />}
    </header>
  )
}

export function HojaVehiculo({ u, foto, numero, n, total, comun, masFotos = 0 }: { u: Unidad; foto?: string; numero: number; n: number; total: number; comun: Comun; masFotos?: number }) {
  const f = fichaDe(u)
  const c = cuentasDe(u)
  // La ficha debe caber entera sobre el pie de la hoja (lo que se ve es lo que sale en el PDF). Con datos de la AMT los
  // motivos crecen: si algo se sale, se quitan primero los motivos del final (los menos importantes), luego la franja de
  // ventajas y, como mínimo, quedan 2 motivos. Se mide en la página real, también cuando terminan de cargar las letras.
  const [recorte, setRecorte] = useState(0)
  const [, setLetras] = useState(0)
  const cuerpo = useRef<HTMLDivElement>(null)
  const todas = razonesDe(u, c)
  const razones = todas.slice(0, [6, 4, 4, 2][recorte])
  const ventajas = recorte >= 2 ? [] : comun.ventajas.slice(0, 4)
  const firma = JSON.stringify([todas, comun.ventajas, u.placa, foto ?? ''])
  useEffect(() => { setRecorte(0) }, [firma])
  useEffect(() => { void document.fonts?.ready.then(() => setLetras((x) => x + 1)) }, [])
  useLayoutEffect(() => {
    const el = cuerpo.current
    const pie = el?.parentElement?.querySelector(':scope > .h-pie')
    if (!el || !pie || recorte >= 3) return
    const fondo = Math.max(...[...el.children].map((x) => x.getBoundingClientRect().bottom))
    if (fondo > pie.getBoundingClientRect().top + 1) setRecorte((x) => Math.min(3, x + 1))
  })
  // Hasta 12 datos (3 filas): la lista ya viene ordenada por importancia, así la ficha nunca se pasa de la hoja
  const datos = f.datos.filter(([k]) => k !== 'Marca' && k !== 'Placa').slice(0, 12)
  const chip = (k: string) => datos.find(([x]) => x === k)?.[1].replace(/\s*\(.*\)$/, '')
  const consultado = u.consulta ? new Date(u.consulta.consultado).toLocaleDateString('es-EC') : ''
  const verificada = !!u.consulta && nivelDeVerificacion({ ...u.consulta, amt: u.amt }) === 'verificada'
  const fuentes = fuentesDe(u)
  return (
    <Hoja clase="h-ficha" n={n} total={total} contacto={comun.contacto} fecha={comun.fecha} mensaje={mensajeVehiculo(u, numero)}>
      <Cabecera contacto={comun.contacto} titulo="Ficha del vehículo" subtitulo={`Vehículo ${String(numero).padStart(2, '0')} del catálogo`} placa={u.placa} />
      <div className="h-cuerpo" ref={cuerpo}>
        <div className="h-heroe">
          <div className={`h-foto${foto ? '' : ' sin-foto'}`}>
            {foto ? <FotoHoja src={foto} alt={`${f.marca} ${f.modelo}`} /> : (
              <div className="h-foto-vacia"><span>{f.marca || 'Vehículo'}</span><strong>{f.anio || u.placa}</strong><em>Pide fotos y video por WhatsApp</em></div>
            )}
            {u.estado === 'reservado' && <span className="h-reservado">Reservado</span>}
            {masFotos > 0 && <span className="h-mas-fotos">+{masFotos} {masFotos === 1 ? 'foto' : 'fotos'} en la hoja siguiente</span>}
          </div>
          <div className="h-heroe-datos">
            <p className="h-marca">{f.marca}</p>
            <h2 className="h-modelo">{f.modelo || u.placa}</h2>
            {u.version && <p className="h-version">{u.version}</p>}
            <div className="h-chips">
              {f.anio && <span>{f.anio}</span>}
              {chip('Cilindraje') && <span>{chip('Cilindraje')}</span>}
              {chip('Kilometraje') && <span>{chip('Kilometraje')}</span>}
            </div>
            {verificada && <p className="h-verificado">{Icono.escudo}Verificado en {listaFuentes(fuentes, true)}</p>}
            <div className="h-precio">
              <small>Precio {u.negociable ? '· negociable' : '· fijo'}</small>
              {(u.precioAnterior ?? 0) > u.precio && <p className="h-antes">Antes <s>{precio(u.precioAnterior!)}</s><b>Nuevo precio</b></p>}
              <strong>{precio(u.precio)}</strong>
              <span>{!c.consultado || c.sinConfirmar ? '' : c.pendientes <= 0 ? 'Sin valores pendientes en el SRI' : u.deudas === 'incluidas' ? 'Incluye los valores pendientes del SRI'
                : <>Con valores del SRI al día: <b>{dinero(c.totalAlDia)}</b></>}</span>
            </div>
          </div>
        </div>

        <section className="h-bloque">
          <h3>Ficha técnica</h3>
          {datos.length ? (
            <dl className="h-tecnica">
              {datos.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}
            </dl>
          ) : <p className="h-nota h-sin-datos">Las fuentes oficiales no tienen datos de la placa {u.placa}. Pide la ficha completa por WhatsApp.</p>}
        </section>

        <div className="h-dos">
          <section className="h-bloque h-valores">
            <h3>Valores pendientes en el SRI</h3>
            {!c.consultado ? <p className="h-nota">El SRI no tiene datos de esta placa.</p>
              : c.sinConfirmar ? <p className="h-nota">No se pudieron consultar en el SRI al preparar esta hoja: verifícalos con la placa {u.placa}.</p>
              : c.pendientes <= 0 ? (
              <p className="h-al-dia">{Icono.check}Sin valores pendientes</p>
            ) : (
              <table>
                <tbody>
                  {c.rubros.slice(0, 6).map((r) => <tr key={r.nombre}><td>{r.nombre}</td><td className="num">{dinero(r.valor)}</td></tr>)}
                </tbody>
                <tfoot><tr><td>Total pendiente</td><td className="num">{dinero(c.pendientes)}</td></tr></tfoot>
              </table>
            )}
            {consultado && <p className="h-nota h-verifica" data-enlace={SRI_PAGINA}>{Icono.escudo}<span>Consultado el {consultado}. <b>Verifícalo tú mismo</b> en srienlinea.sri.gob.ec con la placa {u.placa}.</span></p>}
          </section>

          <section className="h-bloque h-resumen">
            <h3>Resumen del precio</h3>
            <table>
              <tbody>
                <tr><td>Precio de venta</td><td className="num">{dinero(c.precio)}</td></tr>
                {c.pendientes > 0 && <tr><td>Valores pendientes (SRI)</td><td className="num">{u.deudas === 'incluidas' ? 'Incluidos' : `+ ${dinero(c.pendientes)}`}</td></tr>}
              </tbody>
              <tfoot><tr><td>Total con todo al día</td><td className="num">{dinero(c.totalAlDia)}</td></tr></tfoot>
            </table>
          </section>
        </div>

        {razones.length > 0 && (
          <section className="h-bloque">
            <h3>Por qué este precio</h3>
            <ul className="h-razones">{razones.map((r) => <li key={r}>{Icono.check}{r}</li>)}</ul>
          </section>
        )}

        {ventajas.length > 0 && <ul className="h-ventajas fila">{ventajas.map((v) => <li key={v}>{Icono.check}{v}</li>)}</ul>}
      </div>
    </Hoja>
  )
}

/** Hoja de fotos del vehículo (detrás de su ficha): la distribución se adapta a cuántas fotos hay. */
export function HojaGaleria({ u, fotos, numero, n, total, comun }: { u: Unidad; fotos: { id: string; url: string }[]; numero: number; n: number; total: number; comun: Comun }) {
  const f = fichaDe(u)
  const lista = fotos.slice(0, 12)
  const sobran = fotos.length - lista.length
  return (
    <Hoja clase="h-ficha h-galeria" n={n} total={total} contacto={comun.contacto} fecha={comun.fecha} mensaje={mensajeVehiculo(u, numero)}>
      <Cabecera contacto={comun.contacto} titulo="Fotos del vehículo" subtitulo={`${[f.marca, f.modelo, f.anio].filter(Boolean).join(' ')} · vehículo ${String(numero).padStart(2, '0')}`} placa={u.placa} />
      <div className="h-cuerpo">
        <div className={`h-fotos g${lista.length}`}>
          {lista.map((x, i) => <figure key={x.id}><FotoHoja src={x.url} alt={`Foto ${i + 2} de ${f.marca} ${f.modelo}`} /></figure>)}
        </div>
        <div className="h-galeria-pie">
          <div><small>{f.marca} {f.modelo} {f.anio}</small><strong>{precio(u.precio)}</strong></div>
          <p data-enlace={whatsappCon(comun.contacto, mensajeVehiculo(u, numero))}>¿Te gusta? <b>Escríbeme por WhatsApp</b> para agendar tu visita y prueba de manejo, o pide {sobran === 1 ? 'la otra foto' : sobran > 1 ? `las otras ${sobran} fotos` : 'más fotos'} y un video.</p>
        </div>
      </div>
    </Hoja>
  )
}
