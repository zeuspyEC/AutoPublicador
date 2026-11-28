// Página «Catálogo para clientes»: placas con precio → datos oficiales → se eligen por precio, marca o año → PDF con la
// marca del negocio (idéntico a la vista previa) o texto para WhatsApp.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Copiar } from '../componentes/Copiar'
import { almacen } from '../servicios/almacen'
import { aplicarApariencia } from '../servicios/tema'
import { pedirConsulta } from '../placas/consulta'
import { dinero } from '../placas/informe'
import {
  almacenCatalogo, cuentasDe, desdeHistorial, paginasIndice, fechaLarga, filtrar, FILTRO_VACIO, leerLista, nombreCorto, ordenar, precio, precioDeTexto, recortar,
  textoWhatsApp, UNIDAD_VACIA, type Filtro, type Orden, type Unidad,
} from './inventario'
import { borrarFoto, fotoComoDato, guardarFoto } from './fotos'
import { HojaIndice, HojaVehiculo, Portada, type Comun } from './Hojas'
import { contacto as leerContacto, guardarNegocio, guardarTelefono } from './marca'
import { entregarPdf, generarPdf, HOJA, puedeEntregar } from './pdf'

const CLAVE_SELECCION = 'ap.catalogo.seleccion'
const leerSeleccion = (): string[] => { try { return JSON.parse(localStorage.getItem(CLAVE_SELECCION) ?? '[]') } catch { return [] } }

export function Catalogo() {
  const [lista, setLista] = useState<Unidad[]>(() => almacenCatalogo.leer())
  // ?placa=ABC1234 (desde la consulta de placas): se muestra solo ese vehículo
  const [seleccion, setSeleccion] = useState<string[]>(() => {
    const p = new URLSearchParams(location.search).get('placa')
    return p && almacenCatalogo.leer().some((u) => u.placa === p) ? [p] : leerSeleccion()
  })
  const [filtro, setFiltro] = useState<Filtro>(FILTRO_VACIO)
  const [orden, setOrden] = useState<Orden>('precio')
  const [para, setPara] = useState('')
  const [contacto, setContacto] = useState(leerContacto)
  const [fotos, setFotos] = useState<Record<string, string>>({})
  const [aviso, setAviso] = useState('')

  useEffect(() => { aplicarApariencia(almacen.ajustes()) }, [])
  useEffect(() => { almacenCatalogo.guardar(lista) }, [lista])
  useEffect(() => { try { localStorage.setItem(CLAVE_SELECCION, JSON.stringify(seleccion)) } catch { /* sin almacenamiento */ } }, [seleccion])

  const cambiar = (placa: string, cambios: Partial<Unidad>) => setLista((l) => l.map((u) => (u.placa === placa ? { ...u, ...cambios } : u)))

  const visibles = useMemo(() => ordenar(filtrar(lista, filtro), orden), [lista, filtro, orden])
  const elegidos = useMemo(() => visibles.filter((u) => seleccion.includes(u.placa) && u.estado !== 'vendido'), [visibles, seleccion])

  // Fotos de los elegidos (data URL: se dibujan igual en la vista previa y en el PDF)
  useEffect(() => {
    let vivo = true
    void Promise.all(elegidos.filter((u) => u.foto).map(async (u) => [u.placa, await fotoComoDato(u.placa)] as const)).then((pares) => {
      if (vivo) setFotos(Object.fromEntries(pares.filter(([, d]) => d)) as Record<string, string>)
    })
    return () => { vivo = false }
  }, [elegidos])

  return (
    <div className="pagina-catalogo">
      <header className="cabecera-catalogo">
        <div>
          <h1>Catálogo para clientes</h1>
          <p className="ayuda">Placas con su precio → datos oficiales (SRI y ATM) → eliges por precio, marca o año → PDF con tu marca listo para enviar.</p>
        </div>
        <nav className="enlaces-catalogo">
          <a href="../">← AutoPublicador</a>
          <a href="../placas/">Consulta de placas</a>
        </nav>
      </header>

      <DatosNegocio contacto={contacto} alCambiar={() => setContacto(leerContacto())} />
      <Agregar lista={lista} setLista={setLista} setSeleccion={setSeleccion} setAviso={setAviso} />
      {aviso && <p className="aviso" role="status">{aviso}</p>}

      {lista.length > 0 && (
        <Inventario lista={lista} visibles={visibles} seleccion={seleccion} setSeleccion={setSeleccion} filtro={filtro} setFiltro={setFiltro}
          orden={orden} setOrden={setOrden} cambiar={cambiar} setLista={setLista} />
      )}

      {elegidos.length > 0 && <Exportar elegidos={elegidos} fotos={fotos} contacto={contacto} para={para} setPara={setPara} />}
    </div>
  )
}

function DatosNegocio({ contacto, alCambiar }: { contacto: ReturnType<typeof leerContacto>; alCambiar: () => void }) {
  const [tel, setTel] = useState(almacen.perfil()?.telefono ?? '')
  const [negocio, setNegocio] = useState(contacto.negocio)
  return (
    <section className="tarjeta" aria-labelledby="t-negocio">
      <h2 id="t-negocio">Tus datos en el PDF</h2>
      <p className="ayuda">Salen en cada hoja junto al logo. Tu nombre no aparece: solo el negocio, tu número y la ubicación.</p>
      <div className="campos-negocio">
        <label className="campo"><span>Negocio</span>
          <input className="entrada" value={negocio} onChange={(e) => setNegocio(e.target.value)} onBlur={() => { guardarNegocio(negocio.trim()); alCambiar() }} />
        </label>
        <label className="campo"><span>Número de WhatsApp</span>
          <input className="entrada" inputMode="tel" value={tel} placeholder="09…" onChange={(e) => setTel(e.target.value)} onBlur={() => { guardarTelefono(tel.trim()); alCambiar() }} />
        </label>
        <div className="campo"><span>Ubicación</span><p className="valor-fijo">{contacto.ubicacion}</p></div>
      </div>
      {!contacto.telefono && <p className="aviso">Escribe tu número para que el cliente pueda tocarlo en el PDF y escribirte por WhatsApp.</p>}
    </section>
  )
}

function Agregar({ lista, setLista, setSeleccion, setAviso }: {
  lista: Unidad[]; setLista: (f: (l: Unidad[]) => Unidad[]) => void; setSeleccion: (f: (s: string[]) => string[]) => void; setAviso: (s: string) => void
}) {
  const [texto, setTexto] = useState('')
  const [avance, setAvance] = useState<{ hechos: number; total: number } | null>(null)
  const { filas, malas } = leerLista(texto)
  const historial = useMemo(() => desdeHistorial(almacen.historial(), lista), [lista])

  async function agregar() {
    const total = filas.length
    setAvance({ hechos: 0, total })
    // Primero se agregan todas (con su precio) y luego se completan con la consulta, de 3 en 3
    setLista((l) => {
      const nuevas = [...l]
      for (const f of filas) {
        const i = nuevas.findIndex((u) => u.placa === f.placa)
        if (i >= 0) nuevas[i] = { ...nuevas[i], precio: f.precio }
        else nuevas.push({ ...UNIDAD_VACIA, placa: f.placa, precio: f.precio, agregado: new Date().toISOString() })
      }
      return nuevas
    })
    setSeleccion((s) => [...new Set([...s, ...filas.map((f) => f.placa)])])
    let hechos = 0, fallas = 0
    const cola = [...filas]
    await Promise.all(Array.from({ length: 3 }, async () => {
      for (let f = cola.shift(); f; f = cola.shift()) {
        const placa = f.placa
        try {
          const r = recortar(await pedirConsulta(placa, false))
          setLista((l) => l.map((u) => (u.placa === placa ? { ...u, consulta: r, error: undefined } : u)))
        } catch (e) {
          fallas++
          setLista((l) => l.map((u) => (u.placa === placa ? { ...u, error: (e as Error).message } : u)))
        }
        setAvance({ hechos: ++hechos, total })
      }
    }))
    setAvance(null)
    setTexto('')
    setAviso(fallas ? `${total - fallas} de ${total} placas consultadas. Las que fallaron se pueden reintentar en la lista.` : `${total} ${total === 1 ? 'vehículo agregado' : 'vehículos agregados'} con sus datos oficiales.`)
  }

  async function traerHistorial() {
    setLista((l) => [...l, ...historial])
    setSeleccion((s) => [...new Set([...s, ...historial.map((u) => u.placa)])])
    for (const u of historial) {
      try {
        const r = recortar(await pedirConsulta(u.placa, false))
        setLista((l) => l.map((x) => (x.placa === u.placa ? { ...x, consulta: r } : x)))
      } catch (e) { setLista((l) => l.map((x) => (x.placa === u.placa ? { ...x, error: (e as Error).message } : x))) }
    }
  }

  return (
    <section className="tarjeta" aria-labelledby="t-agregar">
      <h2 id="t-agregar">Agregar vehículos</h2>
      <p className="ayuda">Una placa y su precio por línea, por ejemplo «PBA1234 {'->'} 3.990». Se consultan el SRI y la ATM de cada una.</p>
      <textarea id="lista-placas" className="entrada" rows={5} value={texto} onChange={(e) => setTexto(e.target.value)} disabled={!!avance}
        placeholder={'PBA1234 -> 3.990\nPCH7215 -> 4.490'} aria-label="Placas y precios" />
      {malas.length > 0 && <p className="aviso">No se entendió: {malas.join(' · ')}. Escribe «PLACA {'->'} PRECIO».</p>}
      <div className="fila">
        <button type="button" className="boton principal" disabled={!filas.length || !!avance} onClick={() => void agregar()}>
          {avance ? `Consultando ${avance.hechos} de ${avance.total}…` : `Agregar ${filas.length || ''} ${filas.length === 1 ? 'vehículo' : 'vehículos'}`}
        </button>
        {historial.length > 0 && (
          <button type="button" className="boton secundario" onClick={() => void traerHistorial()} disabled={!!avance}>
            Traer {historial.length} del historial de AutoPublicador
          </button>
        )}
      </div>
      {avance && <progress max={avance.total} value={avance.hechos} aria-label="Avance de las consultas" />}
    </section>
  )
}

function Inventario({ lista, visibles, seleccion, setSeleccion, filtro, setFiltro, orden, setOrden, cambiar, setLista }: {
  lista: Unidad[]; visibles: Unidad[]; seleccion: string[]; setSeleccion: (f: (s: string[]) => string[]) => void; filtro: Filtro; setFiltro: (f: Filtro) => void
  orden: Orden; setOrden: (o: Orden) => void; cambiar: (placa: string, c: Partial<Unidad>) => void; setLista: (f: (l: Unidad[]) => Unidad[]) => void
}) {
  const [abierta, setAbierta] = useState('')
  const f = (c: Partial<Filtro>) => setFiltro({ ...filtro, ...c })
  const marcados = visibles.filter((u) => seleccion.includes(u.placa)).length
  return (
    <section className="tarjeta" aria-labelledby="t-inventario">
      <h2 id="t-inventario">Tus vehículos <small>({lista.length})</small></h2>
      <div className="filtros">
        <label className="campo"><span>Buscar marca o modelo</span><input className="entrada" value={filtro.texto} onChange={(e) => f({ texto: e.target.value })} placeholder="Chevrolet, Corsa…" /></label>
        <label className="campo"><span>Precio desde</span><input className="entrada" inputMode="numeric" value={filtro.desde} onChange={(e) => f({ desde: e.target.value })} placeholder="$" /></label>
        <label className="campo"><span>Precio hasta</span><input className="entrada" inputMode="numeric" value={filtro.hasta} onChange={(e) => f({ hasta: e.target.value })} placeholder="$" /></label>
        <label className="campo"><span>Año desde</span><input className="entrada" inputMode="numeric" value={filtro.anioDesde} onChange={(e) => f({ anioDesde: e.target.value.replace(/\D/g, '').slice(0, 4) })} placeholder="2000" /></label>
        <label className="campo"><span>Ordenar</span>
          <select className="entrada" value={orden} onChange={(e) => setOrden(e.target.value as Orden)}>
            <option value="precio">Precio: menor a mayor</option><option value="precio-desc">Precio: mayor a menor</option>
            <option value="anio">Año: más nuevo primero</option><option value="marca">Marca (A–Z)</option>
          </select>
        </label>
      </div>
      <div className="fila">
        <label className="opcion-cat"><input type="checkbox" checked={filtro.sinDeudas} onChange={(e) => f({ sinDeudas: e.target.checked })} /> Solo sin valores pendientes</label>
        <label className="opcion-cat"><input type="checkbox" checked={filtro.verVendidos} onChange={(e) => f({ verVendidos: e.target.checked })} /> Mostrar vendidos</label>
      </div>
      <div className="fila">
        <button type="button" className="boton secundario" onClick={() => setSeleccion((s) => [...new Set([...s, ...visibles.filter((u) => u.estado !== 'vendido').map((u) => u.placa)])])}>Elegir los {visibles.length} que se ven</button>
        <button type="button" className="boton secundario" onClick={() => setSeleccion(() => [])}>Ninguno</button>
        <span className="ayuda">{marcados} elegidos de {visibles.length}</span>
      </div>
      <ul className="inventario">
        {visibles.map((u) => (
          <ItemInventario key={u.placa} u={u} elegido={seleccion.includes(u.placa)} abierta={abierta === u.placa}
            alElegir={(v) => setSeleccion((s) => (v ? [...s, u.placa] : s.filter((x) => x !== u.placa)))}
            alAbrir={() => setAbierta(abierta === u.placa ? '' : u.placa)} cambiar={(c) => cambiar(u.placa, c)}
            quitar={() => { void borrarFoto(u.placa); setLista((l) => l.filter((x) => x.placa !== u.placa)); setSeleccion((s) => s.filter((x) => x !== u.placa)) }} />
        ))}
      </ul>
      {!visibles.length && <p className="ayuda">Ningún vehículo cumple el filtro.</p>}
    </section>
  )
}

function ItemInventario({ u, elegido, abierta, alElegir, alAbrir, cambiar, quitar }: {
  u: Unidad; elegido: boolean; abierta: boolean; alElegir: (v: boolean) => void; alAbrir: () => void; cambiar: (c: Partial<Unidad>) => void; quitar: () => void
}) {
  const c = cuentasDe(u)
  const [reintentando, setReintentando] = useState(false)
  const reintentar = async () => {
    setReintentando(true)
    try { cambiar({ consulta: recortar(await pedirConsulta(u.placa, true)), error: undefined }) } catch (e) { cambiar({ error: (e as Error).message }) }
    setReintentando(false)
  }
  return (
    <li className={`item-inventario${u.estado === 'vendido' ? ' vendido' : ''}`}>
      <div className="item-fila">
        <input type="checkbox" checked={elegido} disabled={u.estado === 'vendido'} onChange={(e) => alElegir(e.target.checked)} aria-label={`Incluir ${u.placa} en el catálogo`} />
        <button type="button" className="item-resumen" onClick={alAbrir} aria-expanded={abierta}>
          <span className="chapa">{u.placa}</span>
          <span className="item-nombre">{u.consulta ? nombreCorto(u) : u.error ? 'No se pudo consultar' : 'Consultando…'}</span>
          <span className="item-precio">{precio(u.precio)}</span>
          {c.consultado && <span className={`item-deuda${c.pendientes > 0 ? ' con' : ''}`}>{c.pendientes > 0 ? `${u.deudas === 'incluidas' ? 'Incluye' : '+'} ${dinero(c.pendientes)} SRI` : 'Sin deudas'}</span>}
          {u.estado !== 'disponible' && <span className={`item-estado ${u.estado}`}>{u.estado === 'vendido' ? 'Vendido' : 'Reservado'}</span>}
        </button>
      </div>
      {u.error && <p className="aviso error">{u.error} <button type="button" className="boton secundario" disabled={reintentando} onClick={() => void reintentar()}>{reintentando ? 'Consultando…' : 'Reintentar'}</button></p>}
      {abierta && <EditorUnidad u={u} cambiar={cambiar} quitar={quitar} reintentar={reintentar} reintentando={reintentando} />}
    </li>
  )
}

function EditorUnidad({ u, cambiar, quitar, reintentar, reintentando }: { u: Unidad; cambiar: (c: Partial<Unidad>) => void; quitar: () => void; reintentar: () => Promise<void>; reintentando: boolean }) {
  const [precioTxt, setPrecioTxt] = useState(String(u.precio))
  const entrada = (campo: 'version' | 'kilometraje' | 'color' | 'transmision' | 'combustible', etiqueta: string, ayuda = '') => (
    <label className="campo"><span>{etiqueta}</span><input className="entrada" value={u[campo]} placeholder={ayuda} inputMode={campo === 'kilometraje' ? 'numeric' : undefined} onChange={(e) => cambiar({ [campo]: e.target.value })} /></label>
  )
  async function elegirFoto(archivo?: File) {
    if (!archivo) return
    await guardarFoto(u.placa, archivo)
    cambiar({ foto: true })
  }
  return (
    <div className="editor-unidad">
      <div className="campos-unidad">
        <label className="campo"><span>Precio</span>
          <input className="entrada" inputMode="decimal" value={precioTxt} onChange={(e) => { setPrecioTxt(e.target.value); const n = precioDeTexto(e.target.value); if (n > 0) cambiar({ precio: n }) }} />
        </label>
        {entrada('kilometraje', 'Kilometraje', '150000')}
        {entrada('color', 'Color')}
        {entrada('version', 'Versión')}
        <label className="campo"><span>Transmisión</span>
          <select className="entrada" value={u.transmision} onChange={(e) => cambiar({ transmision: e.target.value })}>
            <option value="">—</option><option>Manual</option><option>Automática</option>
          </select>
        </label>
        <label className="campo"><span>Combustible</span>
          <select className="entrada" value={u.combustible} onChange={(e) => cambiar({ combustible: e.target.value })}>
            <option value="">—</option><option>Gasolina</option><option>Diésel</option><option>Híbrido</option><option>Eléctrico</option><option>GLP</option>
          </select>
        </label>
        <label className="campo"><span>Estado</span>
          <select className="entrada" value={u.estado} onChange={(e) => cambiar({ estado: e.target.value as Unidad['estado'] })}>
            <option value="disponible">Disponible</option><option value="reservado">Reservado</option><option value="vendido">Vendido</option>
          </select>
        </label>
      </div>
      <fieldset className="campo">
        <legend>Valores pendientes en el SRI</legend>
        <label className="opcion-cat"><input type="radio" checked={u.deudas === 'aparte'} onChange={() => cambiar({ deudas: 'aparte' })} /> Los paga el comprador aparte</label>
        <label className="opcion-cat"><input type="radio" checked={u.deudas === 'incluidas'} onChange={() => cambiar({ deudas: 'incluidas' })} /> El precio ya los incluye</label>
      </fieldset>
      <label className="opcion-cat"><input type="checkbox" checked={u.negociable} onChange={(e) => cambiar({ negociable: e.target.checked })} /> Precio negociable</label>
      <label className="campo"><span>Puntos a favor (uno por línea, salen en «Resumen del precio»)</span>
        <textarea className="entrada" rows={3} value={u.destacados} onChange={(e) => cambiar({ destacados: e.target.value })} placeholder={'Llantas nuevas\nRecién afinado'} />
      </label>
      <div className="fila">
        <label className="boton secundario archivo">{u.foto ? 'Cambiar foto' : 'Agregar foto'}
          <input type="file" accept="image/*" onChange={(e) => void elegirFoto(e.target.files?.[0])} />
        </label>
        {u.foto && <button type="button" className="boton secundario" onClick={() => { void borrarFoto(u.placa); cambiar({ foto: false }) }}>Quitar foto</button>}
        <button type="button" className="boton secundario" disabled={reintentando} onClick={() => void reintentar()}>{reintentando ? 'Consultando…' : 'Actualizar datos oficiales'}</button>
        <button type="button" className="boton peligro" onClick={quitar}>Quitar del catálogo</button>
      </div>
    </div>
  )
}

function Exportar({ elegidos, fotos, contacto, para, setPara }: { elegidos: Unidad[]; fotos: Record<string, string>; contacto: ReturnType<typeof leerContacto>; para: string; setPara: (s: string) => void }) {
  const caja = useRef<HTMLDivElement>(null)
  const [escala, setEscala] = useState(1)
  const [trabajando, setTrabajando] = useState('')
  const [resultado, setResultado] = useState('')
  const entorno = puedeEntregar()
  const comun: Comun = useMemo(() => ({
    contacto, fecha: fechaLarga(), ventajas: almacen.ajustes().beneficios.filter((b) => b.activo).map((b) => b.texto),
  }), [contacto])
  const indices = paginasIndice(elegidos.length)
  const total = indices.length + elegidos.length
  const texto = textoWhatsApp(elegidos, contacto, contacto.negocio)

  useLayoutEffect(() => {
    const el = caja.current
    if (!el) return
    const medir = () => setEscala(Math.min(1, el.clientWidth / HOJA.ancho))
    medir()
    const o = new ResizeObserver(medir)
    o.observe(el)
    return () => o.disconnect()
  }, [])

  async function pdf(compartir: boolean) {
    const hojas = [...(caja.current?.querySelectorAll<HTMLElement>('.hoja') ?? [])]
    if (!hojas.length) return
    setResultado('')
    try {
      const nombre = `Catalogo ${contacto.negocio} ${new Date().toISOString().slice(0, 10)}.pdf`.replace(/\s+/g, '-')
      const blob = await generarPdf(hojas, `Catálogo · ${contacto.negocio}`, (h, t) => setTrabajando(h < t ? `Preparando hoja ${h + 1} de ${t}…` : 'Guardando…'))
      const r = await entregarPdf(blob, nombre, compartir)
      setResultado({ app: 'PDF listo: elige con qué aplicación enviarlo.', compartido: 'PDF compartido.', descargado: `PDF descargado (${(blob.size / 1048576).toFixed(1)} MB).`, cancelado: '' }[r])
    } catch (e) {
      setResultado(`No se pudo crear el PDF: ${(e as Error).message}`)
    } finally { setTrabajando('') }
  }

  return (
    <section className="tarjeta exportar" aria-labelledby="t-exportar">
      <h2 id="t-exportar">Catálogo: {elegidos.length} {elegidos.length === 1 ? 'vehículo' : 'vehículos'} · {total} hojas</h2>
      <label className="campo"><span>Para (opcional: nombre del cliente)</span><input className="entrada" value={para} onChange={(e) => setPara(e.target.value)} placeholder="Ej.: Juan Pérez" /></label>
      <div className="fila acciones-catalogo">
        <button type="button" className="boton principal grande" disabled={!!trabajando || entorno === 'app-antigua'} onClick={() => void pdf(true)}>{trabajando || 'Compartir PDF'}</button>
        <button type="button" className="boton secundario" disabled={!!trabajando || entorno !== 'web'} onClick={() => void pdf(false)}>Descargar PDF</button>
        <Copiar texto={texto} etiqueta="Copiar lista para WhatsApp" />
        <a className="boton secundario" href={`https://wa.me/?text=${encodeURIComponent(texto)}`} target="_blank" rel="noreferrer">Enviar lista por WhatsApp</a>
      </div>
      {entorno === 'app-antigua' && <p className="aviso">Esta versión de la app instalada no puede guardar archivos. Actualiza la app, o abre esta página en Chrome para crear el PDF.</p>}
      {resultado && <p className="aviso" role="status">{resultado}</p>}
      <p className="ayuda">Vista previa: el PDF sale exactamente así.</p>
      <div className="vista-hojas" ref={caja}>
        {indices.map((idx, i) => (
          <MarcoHoja key={`i${i}`} escala={escala}>
            {i === 0 ? <Portada unidades={elegidos} indice={idx} para={para.trim()} comun={comun} total={total} />
              : <HojaIndice unidades={elegidos} indice={idx} n={i + 1} total={total} comun={comun} />}
          </MarcoHoja>
        ))}
        {elegidos.map((u, i) => (
          <MarcoHoja key={u.placa} escala={escala}>
            <HojaVehiculo u={u} foto={fotos[u.placa]} numero={i + 1} n={indices.length + i + 1} total={total} comun={comun} />
          </MarcoHoja>
        ))}
      </div>
    </section>
  )
}

/** La hoja se dibuja a tamaño real (794 px) y se reduce con CSS para caber en el celular. */
function MarcoHoja({ escala, children }: { escala: number; children: React.ReactNode }) {
  return (
    <div className="marco-hoja" style={{ width: HOJA.ancho * escala, height: HOJA.alto * escala }}>
      <div style={{ transform: `scale(${escala})`, transformOrigin: 'top left', width: HOJA.ancho, height: HOJA.alto }}>{children}</div>
    </div>
  )
}
