// Página «Catálogo para clientes»: placas con precio → datos oficiales → fotos → se eligen por precio, marca o año → PDF con
// la marca del negocio (idéntico a la vista previa) o texto para WhatsApp. Todo pasa por el repositorio: en este teléfono o
// en el servidor propio, siempre sincronizado en tiempo real (otras pestañas y otros teléfonos).
import { Bell, Camera, CloudUpload, Download, Eye, EyeOff, KeyRound, RotateCcw, Smartphone, Star, TrendingDown, Trash2, TriangleAlert, X } from 'lucide-react'
import { Ico, Punto } from '../componentes/Ico'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { almacen, guardarJson, leerJson, SIN_ESPACIO } from '../servicios/almacen'
import { Copiar } from '../componentes/Copiar'
import { placasConocidas, sugerir } from '../dominio/sugerencias'
import { usePlacasEquipo } from '../servicios/placasEquipo'
import { SERVIDOR_PLACAS } from '../servicios/placa'
import { configServidor, guardarServidor, pedirJson, probarServidor, servidorDeEstaPagina, usaServidorPropio, type Salud } from '../servicios/servidorPropio'
import { avisarFotosVigentes } from '../servicios/sinConexion'
import { aplicarApariencia } from '../servicios/tema'
import { pedirAmt, pedirConsulta } from '../placas/consulta'
import { registrarConsulta } from '../servicios/registroPlacas'
import { dinero, fechaLarga, precio, precioVenta } from '../dominio/formato'
import {
  alertasDe, camposDe, candidatosHistorial, completarConHistorial, esMoto, cuentasDe, faltantesDe, filtrar, FILTRO_INICIAL, FILTRO_VACIO, fuentesDe, LIMITES, leerLista, listaFuentes,
  NOMBRE_DETALLE, NOMBRES_CAMPO, nombreCorto, normalizarUnidad, odometroDe, oficialesDe, versionDe, ordenar, paginasIndice, precioDeTexto, problemaPrecio, recortar, recortarAmt, seDiceVendido, seOfrece, textoWhatsApp, UNIDAD_VACIA, valorFicha, type CampoManual, type Filtro,
  type Detalle, type Orden, type TipoDetalle, type Unidad,
} from './inventario'
import contrato from '../contrato.json'
import { camposCambiados, precioAnteriorTras } from '../dominio/sincronia'
import { unidadAlHistorial } from '../servicios/sincronizar'
import { CAMPOS_PENDIENTE, completarUnidad, pendientes } from '../dominio/pendientes'
import { Pendientes } from '../componentes/Pendientes'
import { HojaGaleria, HojaIndice, HojaVehiculo, Portada, type Comun } from './Hojas'
import { contacto as leerContacto, guardarNegocio, guardarTelefono, guardarUbicacion, pareceDireccion, ventajasActivas } from './marca'
import { entregarArchivo, esCatalogoGeneral, generarPdf, HOJA, hojaLista, nombrePdf, prepararHojas, prepararPdf, puedeEntregar } from './pdf'
import { alternarEnMiPdf, paraMiPdf, useFotosFuera } from './miSeleccion'
import { anotarSiEsFalla, anotarUso } from '../servicios/uso'
import { carpetasEnEspera, crearRepositorio, leerUnidadesLocales, MAX_FOTOS, type Conflicto, type Datos as DatosCatalogo, type EstadoCola, type EstadoConexion, type Foto, type Repositorio, type NoAceptado, type Quitado, type Automatizacion, type ProgresoFoto, type Procesamiento, conProgreso, fotosDetenidas, resumenMarketplace } from './repositorio'
import { migrarAlServidor, todoEnServidor, ultimoInforme, type InformeMigracion } from './migracion'
import { InformeMigracionVista, RevisionCatalogo } from './Revision'
import { Datos, HistoriaVehiculo } from './Datos'
import { IngresosProveedor, IngresoVehiculo, MinimoVehiculo, PagosDuenos, RolCtx, useEsAdmin, useIdentidad, Vendedores } from './Equipo'
import { FotoServidor, SERVIDOR_CONECTADO } from './FotoServidor'
import { fecha, kilometraje } from '../placas/informe'

// Miniaturas de la lista y del editor (~120 px en pantalla, hasta 3× en el celular): la foto de 1600 px pesa ~400 KB y
// esta ~45 KB. Con 25 vehículos eran ~10 MB solo para abrir la lista (medido: 23 de 25 no cargaban a tiempo).
const MINIATURA = 360
import { LogoMarca } from '../componentes/LogoMarca'

type Detenidas = ReturnType<typeof fotosDetenidas>

const CLAVE_SELECCION = 'ap.catalogo.seleccion'
const COLA_VACIA: EstadoCola = { pendientes: 0, placas: [], conflictos: [], rechazos: [], noAceptados: [], servidorAnterior: false }
const leerSeleccion = (): string[] => leerJson<string[]>(CLAVE_SELECCION, [])
const conServidor = usaServidorPropio

/** Más de lo que tarda una respuesta normal del servidor: así, en el uso corriente, la lista se pinta una sola vez. */
const ESPERA_SERVIDOR = 2500

export function Catalogo() {
  const [repo, setRepo] = useState<Repositorio>(crearRepositorio)
  const [conexion, setConexion] = useState<EstadoConexion>('local')
  const [cola, setCola] = useState<EstadoCola>(COLA_VACIA)
  const [lista, setLista] = useState<Unidad[]>([])
  const [fotos, setFotos] = useState<Record<string, Foto[]>>({})
  const [cargado, setCargado] = useState(false)
  const [historial, setHistorial] = useState(() => almacen.historial())
  const [contacto, setContacto] = useState(leerContacto)
  const [ventajas, setVentajas] = useState(ventajasActivas)
  // ?placa=ABC1234 (desde la consulta de placas): se muestra solo ese vehículo
  const [seleccion, setSeleccion] = useState<string[]>(() => { const p = new URLSearchParams(location.search).get('placa'); return p ? [p] : leerSeleccion() })
  const [filtro, setFiltro] = useState<Filtro>(FILTRO_INICIAL)
  const [orden, setOrden] = useState<Orden>('precio')
  const [para, setPara] = useState('')
  const [aviso, setAviso] = useState('')
  useEffect(() => anotarSiEsFalla('catalogo', 'aviso', aviso), [aviso])
  const [proceso, setProceso] = useState<Procesamiento | null | undefined>(undefined) // cómo va la preparación de fotos en el servidor
  const detenidas = fotosDetenidas(proceso)
  useEffect(() => { const f = () => setAviso('Este teléfono no tiene espacio para guardar más: lo último no quedó guardado aquí. Libera espacio (fotos, apps) o exporta el historial en Ajustes'); addEventListener(SIN_ESPACIO, f); return () => removeEventListener(SIN_ESPACIO, f) }, [])
  const listaRef = useRef(lista)
  useEffect(() => { listaRef.current = lista }, [lista])

  useEffect(() => { aplicarApariencia(almacen.ajustes()) }, [])
  useEffect(() => { guardarJson(CLAVE_SELECCION, seleccion) }, [seleccion])

  // Guardar con una pequeña espera: escribir en un campo no manda una petición por cada tecla
  const esperas = useRef(new Map<string, { reloj: number; hacer: () => void }>())

  // Carga y tiempo real: cada cambio (de esta pestaña, de otra o de otro teléfono) llega aquí
  useEffect(() => {
    let vivo = true
    setCola(COLA_VACIA)
    // Lo que se está escribiendo (aún en la pausa de guardado) no lo pisa una lista que llega en ese momento
    const mostrar = (d: DatosCatalogo) => { setLista((l) => d.unidades.map((u) => (esperas.current.has(u.placa) && l.find((x) => x.placa === u.placa)) || u)); setFotos(d.fotos); setCargado(true) }
    let respondio = false
    const recargar = () => repo.cargar().then((d) => { respondio = true; if (vivo) mostrar(d) })
      .catch((e: Error) => { respondio = true; if (vivo) { setAviso(`No se pudo leer el catálogo: ${e.message}`); setCargado(true) } })
    void recargar()
    // Servidor que no contesta (hasta 30 s para darlo por perdido): mientras tanto se trabaja con la copia del teléfono
    const lento = window.setTimeout(() => void repo.copia?.().then((d) => { if (vivo && d && !respondio) mostrar(d) }), ESPERA_SERVIDOR)
    const fin = repo.escuchar((e) => {
      if (e.tipo === 'todo') void recargar()
      else if (e.tipo === 'unidad') setLista((l) => (l.some((u) => u.placa === e.unidad.placa) ? l.map((u) => (u.placa === e.unidad.placa ? e.unidad : u)) : [...l, e.unidad]))
      else if (e.tipo === 'borrada') { setLista((l) => l.filter((u) => u.placa !== e.placa)); setFotos((f) => { const n = { ...f }; delete n[e.placa]; return n }) }
      else if (e.tipo === 'fotos') setFotos((f) => ({ ...f, [e.placa]: e.fotos }))
      else if (e.tipo === 'progreso') setFotos((f) => (f[e.placa] ? { ...f, [e.placa]: conProgreso(f[e.placa], e.id, e.progreso) } : f))
      else if (e.tipo === 'procesamiento') setProceso(e.procesamiento)
      else if (e.tipo === 'cola') { setCola(e); if (e.rechazos.length) setAviso(`El servidor no aceptó: ${e.rechazos.join(' · ')}`) }
      else if (e.tipo === 'aviso') setAviso(e.texto)
    }, setConexion)
    return () => { vivo = false; clearTimeout(lento); fin() }
  }, [repo])

  // Las fotos que fallaron mientras el servidor no respondía se vuelven a pedir cuando responde
  useEffect(() => { if (conexion === 'conectado') dispatchEvent(new Event(SERVIDOR_CONECTADO)) }, [conexion])
  // Las copias guardadas en el teléfono siguen al catálogo: si una foto se quitó, su copia también (un rato después, sin apuro)
  useEffect(() => {
    if (conexion !== 'conectado' || !cargado) return
    const t = window.setTimeout(() => avisarFotosVigentes(Object.values(fotos).flat().map((f) => f.url)), 5000)
    return () => clearTimeout(t)
  }, [fotos, cargado, conexion])

  const guardar = useCallback((u: Unidad, inmediato = false) => {
    clearTimeout(esperas.current.get(u.placa)?.reloj)
    const hacer = () => {
      esperas.current.delete(u.placa)
      void repo.guardar({ ...u, actualizado: new Date().toISOString() }).catch((e: Error) => setAviso(`No se guardó ${u.placa}: ${e.message}`))
    }
    if (inmediato) hacer(); else esperas.current.set(u.placa, { reloj: window.setTimeout(hacer, 450), hacer })
  }, [repo])
  // Al cerrar o salir de la app, lo que esperaba la pausa de escritura se guarda YA (antes se perdía la última edición)
  useEffect(() => {
    const vaciar = () => { for (const { reloj, hacer } of [...esperas.current.values()]) { clearTimeout(reloj); hacer() } }
    const alOcultar = () => { if (document.visibilityState === 'hidden') vaciar() }
    addEventListener('pagehide', vaciar)
    document.addEventListener('visibilitychange', alOcultar)
    return () => { removeEventListener('pagehide', vaciar); document.removeEventListener('visibilitychange', alOcultar) }
  }, [])

  const cambiar = useCallback((placa: string, cambios: Partial<Unidad>, inmediato = false) => {
    const u = listaRef.current.find((x) => x.placa === placa)
    if (!u) return
    const nueva = { ...u, ...cambios }
    nueva.decirVendido = seDiceVendido(nueva) // si deja de estar vendido, la marca se quita
    setLista((l) => l.map((x) => (x.placa === placa ? nueva : x)))
    guardar(nueva, inmediato)
    // Estado de venta compartido con el historial de AutoPublicador (misma placa)
    if (cambios.estado) for (const p of almacen.historial().filter((x) => x.placa === placa)) almacen.cambiarEstado(p.id, cambios.estado)
    // Precio, precio anterior, datos y correcciones de la ficha: también en las publicaciones de esa placa, al instante
    if (unidadAlHistorial(nueva, camposCambiados(u, nueva))) setHistorial(almacen.historial())
  }, [guardar])

  // Cambios hechos en AutoPublicador (otra pestaña o la app): perfil, ajustes, historial y servidor, al instante
  useEffect(() => {
    const f = (e: StorageEvent) => {
      if (e.key === 'ap.perfil' || e.key === 'ap.ajustes' || e.key === 'ap.catalogo.marca') {
        setContacto(leerContacto())
        setVentajas(ventajasActivas())
      }
      if (e.key === 'ap.historial') {
        const h = almacen.historial()
        setHistorial(h)
        for (const p of h) {
          const u = listaRef.current.find((x) => x.placa === p.placa)
          if (u && (p.estado ?? 'disponible') !== u.estado) cambiar(u.placa, { estado: p.estado ?? 'disponible' }, true)
        }
      }
      if (e.key === 'ap.servidor') setRepo(crearRepositorio())
    }
    addEventListener('storage', f)
    return () => removeEventListener('storage', f)
  }, [cambiar])

  const completas = useMemo(() => lista.map((u) => completarConHistorial(u, historial)), [lista, historial])
  const visibles = useMemo(() => ordenar(filtrar(completas, filtro), orden), [completas, filtro, orden])
  const elegidos = useMemo(() => visibles.filter((u) => seleccion.includes(u.placa) && seOfrece(u)), [visibles, seleccion])
  // Roles (v0.43): un vendedor no ve lo que es solo del administrador (el servidor igual se lo negaría)
  const identidad = useIdentidad(repo.tipo === 'servidor', conexion)
  const esAdmin = identidad?.rol === 'admin'
  const c = useMemo(() => (repo.tipo === 'servidor' ? configServidor() : null), [repo])
  // Cuando algo cambia de estado (se vende), los pagos a dueños se recalculan
  const versionIngresos = useMemo(() => lista.map((u) => `${u.placa}:${u.estado}:${u.precio}`).join('|'), [lista])

  async function quitar(placa: string) {
    setLista((l) => l.filter((x) => x.placa !== placa))
    setSeleccion((s) => s.filter((x) => x !== placa))
    await repo.borrar(placa).catch((e: Error) => setAviso(e.message))
  }

  const pagina = (
    <main className="pagina-catalogo">
      <header className="cabecera-catalogo">
        <LogoMarca />
        <div>
          <h1>Catálogo para clientes</h1>
          <p className="ayuda">Placas con su precio → datos oficiales → fotos → eliges por precio, marca o año → PDF con tu marca listo para enviar.</p>
        </div>
        <nav className="enlaces-catalogo" aria-label="Otras herramientas">
          <a href="../">← AutoPublicador</a>
          <a href="../placas/">Consulta de placas</a>
        </nav>
      </header>

      <Conexion repo={repo} conexion={conexion} cola={cola} alCambiar={() => setRepo(crearRepositorio())} setAviso={setAviso} />
      {c && identidad?.rol === 'vendedor' && <p className="ayuda rol-vendedor" role="status">Entraste como <strong>{identidad.nombre}</strong> (vendedor): agregas vehículos y fotos, cambias precios y marcas reservado o vendido.</p>}
      {c && esAdmin && <Vendedores c={c} />}
      {cola.conflictos.length > 0 && <Conflictos conflictos={cola.conflictos} repo={repo} />}
      {cola.noAceptados.length > 0 && <NoAceptados lista={cola.noAceptados} repo={repo} />}
      {repo.tipo === 'servidor' && conexion === 'conectado' && <AvisosDelServidor repo={repo} />}
      {repo.tipo === 'servidor' && esAdmin && configServidor() && <RevisionCatalogo c={configServidor()!} alCambiar={() => setRepo(crearRepositorio())} />}
      {/* key: si los datos cambian en AutoPublicador (otra pestaña), los campos se rehacen con lo nuevo al instante */}
      <DatosNegocio key={`${contacto.negocio}|${contacto.telefono}|${contacto.ubicacion}`} contacto={contacto} alCambiar={() => setContacto(leerContacto())} />
      <Agregar lista={lista} repo={repo} setLista={setLista} setSeleccion={setSeleccion} setAviso={setAviso} />
      {aviso && <p className="aviso" role="status">{aviso} <button type="button" className="enlace" onClick={() => setAviso('')}>Cerrar</button></p>}

      {!cargado ? <p className="ayuda cargando-catalogo">Cargando el catálogo…</p> : lista.length > 0 && (
        <Inventario detenidas={detenidas} total={lista.length} todas={completas} visibles={visibles} fotos={fotos} repo={repo} porSubir={cola.placas} servidorAnterior={cola.servidorAnterior} seleccion={seleccion} setSeleccion={setSeleccion} filtro={filtro}
          setFiltro={setFiltro} orden={orden} setOrden={setOrden} cambiar={cambiar} quitar={quitar} setFotos={setFotos} setAviso={setAviso} />
      )}

      {elegidos.length > 0 && <Exportar elegidos={elegidos} fotos={fotos} contacto={contacto} ventajas={ventajas} para={para} setPara={setPara} />}
      {cargado && <Feria lista={lista} />}
      {repo.tipo === 'servidor' && <AutomatizacionVista repo={repo} />}
      {c && esAdmin && <PagosDuenos />}
      {repo.tipo === 'servidor' && esAdmin && <Papelera repo={repo} setAviso={setAviso} />}
      {repo.tipo === 'servidor' && esAdmin && configServidor() && <Datos c={configServidor()!} />}
    </main>
  )
  // Sin servidor no hay roles: el teléfono es del dueño (puede todo). Lo privado solo se pide si es el administrador
  return (
    <RolCtx.Provider value={repo.tipo !== 'servidor' || esAdmin}>
      <IngresosProveedor c={c && esAdmin ? c : null} version={versionIngresos}>{pagina}</IngresosProveedor>
    </RolCtx.Provider>
  )
}

function Conexion({ repo, conexion, cola, alCambiar, setAviso }: { repo: Repositorio; conexion: EstadoConexion; cola: EstadoCola; alCambiar: () => void; setAviso: (s: string) => void }) {
  const actual = configServidor()
  // Abierta desde el propio servidor sin la clave en el enlace: se sugiere él; si no, la dirección fija del negocio
  const sugerido = actual ? null : servidorDeEstaPagina()
  const [url, setUrl] = useState(actual?.url ?? sugerido ?? SERVIDOR_PLACAS)
  const [clave, setClave] = useState(actual?.clave ?? '')
  const [estado, setEstado] = useState<{ salud?: Salud; error?: string; probando?: boolean }>({})
  const [migrando, setMigrando] = useState('')
  const [informe, setInforme] = useState<InformeMigracion | null>(ultimoInforme)
  const locales = leerUnidadesLocales().length
  const etiqueta = { local: 'Solo en este teléfono', conectado: 'Servidor del negocio · tiempo real', conectando: 'Conectando con el servidor del negocio…', 'sin-conexion': repo.tipo === 'servidor' ? 'Sin conexión · trabajas con la copia de este teléfono' : 'Sin conexión con el servidor del negocio · reintentando', 'clave-incorrecta': 'La clave del negocio no es correcta (o te quitaron el acceso: pide tu enlace al administrador)' }[conexion]
  const punto = ({ local: 'neutro', conectado: 'ok', conectando: 'espera', 'sin-conexion': 'mal', 'clave-incorrecta': 'mal' } as const)[conexion]

  async function conectar() {
    setEstado({ probando: true })
    const r = await probarServidor({ url, clave })
    setEstado(r)
    if (!r.error) { guardarServidor({ url, clave }); alCambiar() }
  }
  async function migrar(soloRevisar = false) {
    const c = configServidor()
    if (!c) return
    try {
      const i = await migrarAlServidor(c, setMigrando, { soloRevisar })
      setInforme(i)
      if (soloRevisar) return // el resultado se ve en el aviso y en el informe, sin cambiar nada
      const problemas = i.errores.length + i.fotos.fallidas
      setAviso(`${problemas ? `Terminó con ${problemas} problema(s) (detalle abajo): ` : 'Listo: '}${i.vehiculos.nuevos.length} vehículos nuevos y ${i.fotos.subidas} fotos subidas; ${i.fotos.yaEstaban + i.fotos.parecidas} fotos ya estaban (no se duplicaron). Lo de este teléfono se conserva.`)
      alCambiar()
    } catch (e) { if (!soloRevisar) setAviso(`No se pudo pasar al servidor: ${(e as Error).message}`); setInforme(ultimoInforme()) } finally { setMigrando('') }
  }
  // Al conectarse, el teléfono compara lo que aún guarda con el servidor (sin enviar nada): así el aviso dice de verdad si
  // falta algo, en vez de contar siempre los vehículos guardados aquí como «solo en este teléfono» aunque ya estén allá
  const revisado = useRef(false)
  useEffect(() => {
    if (repo.tipo !== 'servidor' || conexion !== 'conectado' || !locales || revisado.current) return
    revisado.current = true
    void migrar(true)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repo.tipo, conexion, locales])
  const alDia = todoEnServidor(informe)
  const faltan = (informe?.vehiculos.faltan?.length ?? 0), fotosFaltan = informe?.fotos.faltan ?? 0, quitados = informe?.vehiculos.quitados?.length ?? 0
  return (
    <details className="tarjeta conexion" open={!!estado.error || !actual || conexion === 'clave-incorrecta'}>
      <summary>
        <span className={`estado-conexion ${conexion === 'sin-conexion' ? 'desconectado' : conexion}`} role="status">{conexion === 'local' ? <Ico i={Smartphone} /> : conexion === 'clave-incorrecta' ? <Ico i={KeyRound} /> : <Punto estado={punto} />}{etiqueta}</span>
        <span className="ayuda">Catálogo compartido con tu equipo</span>
        {cola.pendientes > 0 && <span className="por-subir" role="status"><Ico i={CloudUpload} /> {cola.pendientes} {cola.pendientes === 1 ? 'cambio' : 'cambios'} por subir</span>}
      </summary>
      {repo.tipo === 'servidor' && conexion === 'sin-conexion' && (
        <p className="aviso">Sin señal con el servidor del negocio: ves la última copia guardada en este teléfono y puedes seguir trabajando. Lo que cambies queda guardado aquí (aunque cierres la app) y se envía solo al volver la conexión; tu equipo lo verá entonces.</p>
      )}
      {sugerido && <p className="aviso">Abriste el catálogo desde el servidor del negocio: escribe su clave para ver y editar el catálogo compartido.</p>}
      <p className="ayuda">
        {actual
          ? 'Conectado al servidor del negocio: el catálogo y las fotos se comparten al instante con todo tu equipo, por una conexión cifrada.'
          : 'Escribe la clave del negocio (o abre el enlace que te compartieron) para usar el catálogo compartido con tu equipo, al instante y por una conexión cifrada. Sin conectar, lo que hagas queda solo en este teléfono.'}
      </p>
      <div className="campos-negocio">
        <label className="campo"><span>Clave del negocio</span><input id="clave-negocio" className="entrada" type="password" value={clave} onChange={(e) => setClave(e.target.value)} autoComplete="off" /></label>
      </div>
      <details className="avanzado">
        <summary>Otra dirección de servidor (opcional)</summary>
        <label className="campo"><span>Dirección del servidor</span><input id="direccion-servidor" className="entrada" inputMode="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" /></label>
      </details>
      {repo.tipo === 'servidor' && locales > 0 && (migrando && !informe?.terminado
        ? <p className="ayuda" role="status">{migrando}</p>
        : alDia
          ? <p className="aviso ok" role="status">Comprobado con el servidor{informe?.soloRevision ? ` (${new Date(informe.fecha).toLocaleString('es-EC')})` : ''}: {quitados ? `de los ${locales} vehículos guardados en este teléfono, ${locales - quitados} ${locales - quitados === 1 ? 'está' : 'están'} en el servidor con sus fotos y ${quitados} ${quitados === 1 ? 'se quitó' : 'se quitaron'} del catálogo a propósito (no se vuelve${quitados === 1 ? '' : 'n'} a subir)` : `${locales === 1 ? 'el vehículo guardado' : `los ${locales} vehículos guardados`} en este teléfono ya ${locales === 1 ? 'está' : 'están'} en el servidor con sus fotos`}. No hace falta pasar nada.</p>
          : informe?.soloRevision && informe.terminado && !informe.errores.length
            ? <p className="aviso" role="status">Comprobado con el servidor: falta{faltan + fotosFaltan === 1 ? '' : 'n'} {[faltan && `${faltan} ${faltan === 1 ? 'vehículo' : 'vehículos'}`, fotosFaltan && `${fotosFaltan} ${fotosFaltan === 1 ? 'foto' : 'fotos'}`, informe.vehiculos.completados.length && `datos de ${informe.vehiculos.completados.length} ${informe.vehiculos.completados.length === 1 ? 'vehículo' : 'vehículos'}`].filter(Boolean).join(', ')} de este teléfono. Toca «Pasar lo que falta»: no se duplica nada y lo del servidor no se pierde.</p>
            : <p className="aviso">Tienes {locales} {locales === 1 ? 'vehículo guardado' : 'vehículos guardados'} en este teléfono, con sus fotos (no se perdieron). {conexion === 'conectado' ? 'No se pudo comprobar si ya están en el servidor (detalle abajo).' : 'Al conectarte se comprueba solo si ya están en el servidor.'} Si faltan, toca «Pasar de este teléfono al servidor»: no se duplica nada y lo del servidor no se pierde.</p>)}
      <div className="fila">
        <button type="button" className="boton principal" disabled={!url || !clave.trim() || estado.probando} onClick={() => void conectar()}>{estado.probando ? 'Conectando…' : actual ? 'Guardar y reconectar' : 'Conectar'}</button>
        {actual && <button type="button" className="boton secundario" onClick={() => { guardarServidor(null); setUrl(SERVIDOR_PLACAS); setClave(''); setEstado({}); alCambiar() }}>Desconectar (usar solo este teléfono)</button>}
        {repo.tipo === 'servidor' && locales > 0 && (alDia
          ? <button type="button" className="boton secundario" disabled={!!migrando} onClick={() => void migrar(true)}>{migrando || 'Comprobar de nuevo'}</button>
          : <button type="button" className="boton secundario" disabled={!!migrando} onClick={() => void migrar()}>{migrando || (informe?.soloRevision && informe.terminado && !informe.errores.length ? 'Pasar lo que falta' : `Pasar de este teléfono al servidor (${locales})`)}</button>)}
      </div>
      {conexion === 'clave-incorrecta' && !estado.error && <p className="aviso error">El servidor no acepta esta clave (pudo cambiar). Abre el enlace más reciente del equipo o escribe la clave nueva y toca «Guardar y reconectar».</p>}
      {estado.error && <p className="aviso error">{estado.error}</p>}
      {estado.salud && !estado.error && <p className="aviso ok">Conectado al servidor del negocio.</p>}
      {repo.tipo === 'servidor' && informe && <InformeMigracionVista informe={informe} />}
    </details>
  )
}

function DatosNegocio({ contacto, alCambiar }: { contacto: ReturnType<typeof leerContacto>; alCambiar: () => void }) {
  const [tel, setTel] = useState(almacen.perfil()?.telefono ?? '')
  const [negocio, setNegocio] = useState(contacto.negocio)
  const [ubicacion, setUbicacion] = useState(contacto.ubicacion)
  return (
    <section className="tarjeta" aria-labelledby="t-negocio">
      <h2 id="t-negocio">Tus datos en el PDF</h2>
      <p className="ayuda">Salen en cada hoja junto al logo. Tu nombre no aparece: solo el negocio, tu número y el sector. Pon solo el sector (p. ej. «El Inca»), no la dirección exacta: el cliente te escribe para agendar la visita y así sabes que vino por ti.</p>
      <div className="campos-negocio">
        <label className="campo"><span>Negocio</span>
          <input id="negocio" className="entrada" value={negocio} onChange={(e) => setNegocio(e.target.value)} onBlur={() => { guardarNegocio(negocio.trim()); alCambiar() }} />
        </label>
        <label className="campo"><span>Número de WhatsApp</span>
          <input id="telefono-negocio" className="entrada" inputMode="tel" value={tel} placeholder="09…" onChange={(e) => setTel(e.target.value)} onBlur={() => { guardarTelefono(tel.trim()); alCambiar() }} />
        </label>
        <label className="campo"><span>Sector (sin la dirección exacta)</span>
          <input id="ubicacion-negocio" className="entrada" value={ubicacion} placeholder="Ej.: El Inca" onChange={(e) => setUbicacion(e.target.value)} onBlur={() => { guardarUbicacion(ubicacion.trim()); alCambiar() }} />
        </label>
      </div>
      {pareceDireccion(ubicacion) && <p className="aviso" role="status">Eso parece la dirección exacta del patio. Pon solo el sector: si el cliente la ve, puede ir directo sin escribirte y no sabrás que vino por tu catálogo.</p>}
      {!contacto.telefono && <p className="aviso">Escribe tu número para que el cliente pueda tocarlo en el PDF y escribirte por WhatsApp.</p>}
    </section>
  )
}

/** Consulta las fuentes oficiales de una placa: SRI + ATM siempre; AMT (kilometraje y RTV) solo con el servidor propio. */
async function consultarUnidad(placa: string, nuevo: boolean): Promise<Partial<Unidad>> {
  const [c, a] = await Promise.all([pedirConsulta(placa, nuevo), conServidor() ? pedirAmt(placa, nuevo) : Promise.resolve(null)])
  // También queda en «Placas consultadas» de AutoPublicador (se apaga en Historial); no demora el catálogo
  if (c.sri?.encontrada) void registrarConsulta(placa, a)
  return { consulta: recortar(c), ...(a?.encontrada ? { amt: recortarAmt(a) } : {}), error: undefined }
}

function Agregar({ lista, repo, setLista, setSeleccion, setAviso }: {
  lista: Unidad[]; repo: Repositorio; setLista: (f: (l: Unidad[]) => Unidad[]) => void; setSeleccion: (f: (s: string[]) => string[]) => void; setAviso: (s: string) => void
}) {
  const [texto, setTexto] = useState('')
  const [avance, setAvance] = useState<{ hechos: number; total: number } | null>(null)
  const listaActual = useRef(lista) // la versión más reciente: los datos oficiales se suman sin pisar lo editado mientras tanto
  useEffect(() => { listaActual.current = lista }, [lista])
  const { filas, malas } = leerLista(texto)
  const [verHistorial, setVerHistorial] = useState(false)
  const [elegidas, setElegidas] = useState<string[]>([])
  const [vueltaHistorial, setVueltaHistorial] = useState(0) // se vuelve a leer tras borrar del historial
  const historial = useMemo(() => candidatosHistorial(almacen.historial(), lista), [lista, vueltaHistorial]) // eslint-disable-line react-hooks/exhaustive-deps
  function traer(ids: string[]) {
    const lasDe = historial.filter((c) => ids.includes(c.id)).map((c) => c.unidad)
    if (!lasDe.length) return
    setElegidas((e) => e.filter((x) => !ids.includes(x)))
    void procesar(lasDe)
  }
  function borrarDelHistorial(id: string, titulo: string) {
    if (!confirm(`¿Borrar «${titulo}» del historial de AutoPublicador? (No toca el catálogo)`)) return
    almacen.borrarDeHistorial(id)
    setElegidas((e) => e.filter((x) => x !== id))
    setVueltaHistorial((n) => n + 1)
    setAviso(`«${titulo}» se borró del historial.`)
  }
  // Sugerencias para la placa de la línea donde está el cursor (historial propio + equipo; no las que ya están en el catálogo)
  const caja = useRef<HTMLTextAreaElement>(null)
  const [cursor, setCursor] = useState(0)
  const equipo = usePlacasEquipo()
  const conocidas = useMemo(() => placasConocidas(almacen.placas(), almacen.historial(), equipo).filter((c) => !lista.some((u) => u.placa === c.placa)), [equipo, lista])
  const inicioLinea = texto.lastIndexOf('\n', cursor - 1) + 1
  const finLinea = texto.indexOf('\n', cursor) < 0 ? texto.length : texto.indexOf('\n', cursor)
  const tramo = /^\s*([A-Za-z0-9-]*)/.exec(texto.slice(inicioLinea, finLinea))?.[1] ?? ''
  const sugeridas = tramo.length >= 2 && cursor - inicioLinea <= tramo.length + (texto.slice(inicioLinea).length - texto.slice(inicioLinea).trimStart().length)
    ? sugerir(tramo, conocidas, 4).filter((x) => x.placa !== tramo.toUpperCase()) : []
  function completar(placa: string) {
    const linea = texto.slice(inicioLinea, finLinea).replace(/^(\s*)[A-Za-z0-9-]*\s*(->)?\s*/, (_m, esp) => `${esp}${placa} -> `)
    const nuevo = texto.slice(0, inicioLinea) + linea + texto.slice(finLinea)
    setTexto(nuevo)
    ponerCursor.current = inicioLinea + linea.length
  }
  // El cursor va al final de la línea completada en el mismo pintado (si no, lo que se escribe enseguida cae antes)
  const ponerCursor = useRef<number | null>(null)
  useLayoutEffect(() => {
    const pos = ponerCursor.current
    if (pos === null || !caja.current) return
    ponerCursor.current = null
    caja.current.focus()
    caja.current.setSelectionRange(pos, pos)
    setCursor(pos)
  }, [texto])

  /** Guarda las unidades con su precio y luego las completa con los datos oficiales, de 3 en 3. */
  const enCurso = useRef(false) // el botón se deshabilita recién al pintar: dos toques seguidos no lanzan dos tandas
  async function procesar(nuevas: Unidad[]) {
    if (enCurso.current) return { total: 0, fallas: 0 }
    enCurso.current = true
    try { return await procesarUnaVez(nuevas) } finally { enCurso.current = false }
  }
  async function procesarUnaVez(nuevas: Unidad[]) {
    const total = nuevas.length
    setAvance({ hechos: 0, total })
    setLista((l) => [...l.filter((u) => !nuevas.some((n) => n.placa === u.placa)), ...nuevas])
    setSeleccion((s) => [...new Set([...s, ...nuevas.map((u) => u.placa)])])
    const noGuardo = (u: Unidad) => (e: Error) => setAviso(`No se guardó ${u.placa}: ${e.message}`)
    await Promise.all(nuevas.map((u) => repo.guardar(u).catch(noGuardo(u))))
    let hechos = 0, fallas = 0
    const cola = [...nuevas]
    await Promise.all(Array.from({ length: 3 }, async () => {
      for (let u = cola.shift(); u; u = cola.shift()) {
        // Los datos oficiales se suman a la versión ACTUAL del vehículo: lo que la persona cambió mientras se consultaba
        // (precio, estado, kilometraje…) no se pisa con la copia del momento en que se agregó
        let datos: Partial<Unidad>
        try { datos = await consultarUnidad(u.placa, false) } catch (e) { fallas++; datos = { error: (e as Error).message } }
        const completa: Unidad = { ...(listaActual.current.find((x) => x.placa === u.placa) ?? u), ...datos }
        setLista((l) => l.map((x) => (x.placa === completa.placa ? completa : x)))
        await repo.guardar(completa).catch(noGuardo(completa))
        setAvance({ hechos: ++hechos, total })
      }
    }))
    setAvance(null)
    return { total, fallas }
  }

  async function agregar() {
    const ahora = new Date().toISOString()
    // Placa que ya estaba con otro precio: si bajó, el anterior queda como «Antes» (en el PDF, WhatsApp y AutoPublicador)
    const nuevas = filas.map((f) => {
      const ya = lista.find((u) => u.placa === f.placa)
      if (!ya) return { ...UNIDAD_VACIA, placa: f.placa, precio: f.precio, agregado: ahora }
      const n = { ...ya, precio: f.precio, precioAnterior: precioAnteriorTras(f.precio, ya.precio, ya.precioAnterior) || undefined }
      unidadAlHistorial(n, camposCambiados(ya, n))
      return n
    })
    const { total, fallas } = await procesar(nuevas)
    if (!total) return // otra tanda en curso (doble toque)
    setTexto('')
    setAviso(fallas ? `${total - fallas} de ${total} placas consultadas. Las que fallaron se pueden reintentar en la lista.` : `${total} ${total === 1 ? 'vehículo agregado' : 'vehículos agregados'} con sus datos oficiales.`)
  }

  return (
    <section className="tarjeta" aria-labelledby="t-agregar">
      <h2 id="t-agregar">Agregar vehículos</h2>
      <p className="ayuda">Una placa y su precio por línea, por ejemplo «PBA1234 {'->'} 3.990». Se consultan las fuentes oficiales de cada una.</p>
      <textarea id="lista-placas" ref={caja} className="entrada" rows={4} value={texto} disabled={!!avance}
        onChange={(e) => { setTexto(e.target.value); setCursor(e.target.selectionStart) }} onSelect={(e) => setCursor(e.currentTarget.selectionStart)}
        placeholder={'PBA1234 -> 3.990\nPCH7215 -> 4.490'} aria-label="Placas y precios" />
      {sugeridas.length > 0 && (
        <div className="sugerencias-linea" role="group" aria-label="Placas conocidas para esta línea">
          {sugeridas.map((x) => (
            <button key={x.placa} type="button" className="chip" onMouseDown={(e) => e.preventDefault()} onClick={() => completar(x.placa)}>
              <strong>{x.placa}</strong>{x.vehiculo ? ` · ${x.vehiculo}` : ''}
            </button>
          ))}
        </div>
      )}
      {malas.length > 0 && <p className="aviso">No se entendió: {malas.join(' · ')}. Escribe «PLACA {'->'} PRECIO».</p>}
      <div className="fila botones">
        <button type="button" className="boton principal" disabled={!filas.length || !!avance} onClick={() => void agregar()}>
          {avance ? `Consultando ${avance.hechos} de ${avance.total}…` : `Agregar ${filas.length || ''} ${filas.length === 1 ? 'vehículo' : 'vehículos'}`}
        </button>
        {historial.length > 0 && (
          <button type="button" className="boton secundario" aria-expanded={verHistorial} aria-controls="del-historial" onClick={() => setVerHistorial((x) => !x)}>
            {verHistorial ? 'Ocultar el historial' : `Elegir del historial de AutoPublicador (${historial.length})`}
          </button>
        )}
      </div>
      {verHistorial && historial.length > 0 && (
        <div id="del-historial" className="del-historial">
          <p className="ayuda">Publicaciones guardadas en AutoPublicador que no están en el catálogo. Trae solo las que quieras mandar; las que ya no sirvan bórralas del historial.</p>
          <ul>
            {historial.map((c) => (
              <li key={c.id}>
                <label className="casilla">
                  <input type="checkbox" checked={elegidas.includes(c.id)} onChange={(e) => setElegidas((l) => e.target.checked ? [...l, c.id] : l.filter((x) => x !== c.id))} />
                  <span><span className="chapa">{c.unidad.placa}</span> {c.titulo} · <strong>{precioVenta(c.unidad.precio)}</strong></span>
                </label>
                <button type="button" className="boton secundario" disabled={!!avance} onClick={() => traer([c.id])} aria-label={`Traer ${c.unidad.placa} al catálogo`}>Traer</button>
                <button type="button" className="icono" title="Borrar del historial" aria-label={`Borrar ${c.unidad.placa} del historial`} onClick={() => borrarDelHistorial(c.id, `${c.unidad.placa} ${c.titulo}`)}><Ico i={Trash2} /></button>
              </li>
            ))}
          </ul>
          <div className="fila botones">
            <button type="button" className="boton principal" disabled={!elegidas.length || !!avance} onClick={() => traer(elegidas)}>
              Traer {elegidas.length || ''} {elegidas.length === 1 ? 'elegida' : 'elegidas'}
            </button>
            <button type="button" className="boton secundario" disabled={!!avance} onClick={() => traer(historial.map((c) => c.id))}>Traer todas ({historial.length})</button>
          </div>
        </div>
      )}
      {avance && <progress max={avance.total} value={avance.hechos} aria-label="Avance de las consultas" />}
    </section>
  )
}

function Inventario({ detenidas, total, todas, visibles, fotos, repo, porSubir, servidorAnterior, seleccion, setSeleccion, filtro, setFiltro, orden, setOrden, cambiar, quitar, setFotos, setAviso }: {
  detenidas: Detenidas; total: number; todas: Unidad[]; visibles: Unidad[]; fotos: Record<string, Foto[]>; repo: Repositorio; porSubir: string[]; servidorAnterior: boolean; seleccion: string[]; setSeleccion: (f: (s: string[]) => string[]) => void
  filtro: Filtro; setFiltro: (f: Filtro) => void; orden: Orden; setOrden: (o: Orden) => void; cambiar: (placa: string, c: Partial<Unidad>, inmediato?: boolean) => void
  quitar: (placa: string) => void; setFotos: (f: (x: Record<string, Foto[]>) => Record<string, Foto[]>) => void; setAviso: (s: string) => void
}) {
  const [abierta, setAbierta] = useState('')
  const f = (c: Partial<Filtro>) => setFiltro({ ...filtro, ...c })
  // Los reservados y vendidos no se muestran, pero la ficha abierta no desaparece al marcarla: ahí mismo se corrige un toque
  // equivocado o se elige si se les puede decir a los clientes que se vendió. Al cerrarla sale de la lista
  const recienApartada = todas.find((u) => u.placa === abierta && !seOfrece(u) && !visibles.includes(u) && filtrar([u], { ...filtro, verNoDisponibles: true }).length > 0)
  const enLista = recienApartada ? ordenar(todas.filter((u) => u === recienApartada || visibles.includes(u)), orden) : visibles
  const ofrecidos = visibles.filter(seOfrece) // los que pueden ir en el PDF
  const marcados = ofrecidos.filter((u) => seleccion.includes(u.placa)).length
  const filtrando = JSON.stringify(filtro) !== JSON.stringify(FILTRO_INICIAL)
  // Avisos: qué le falta a cada vehículo (se completa aquí mismo y llega a AutoPublicador al instante)
  const avisos = useMemo(() => pendientes([], todas.filter((u) => u.consulta || u.error), Object.fromEntries(Object.entries(fotos).map(([k, v]) => [k, v.length]))), [todas, fotos])
  const nImportantes = avisos.filter((p) => p.importantes > 0).length
  const irA = (placa: string) => {
    if (!visibles.some((u) => u.placa === placa)) setFiltro(FILTRO_VACIO)
    setAbierta(placa)
    setTimeout(() => [...document.querySelectorAll('.item-inventario')].find((x) => x.textContent?.includes(placa))?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 80)
  }
  return (
    <section className="tarjeta" aria-labelledby="t-inventario">
      <div className="titulo-seccion">
        <h2 id="t-inventario">Tus vehículos <small>({total})</small></h2>
        {filtrando && <button type="button" className="enlace" onClick={() => setFiltro(FILTRO_INICIAL)}>Quitar filtros</button>}
      </div>
      {avisos.length > 0 && (
        <details className={`avisos-catalogo${nImportantes ? ' importante' : ''}`} open={nImportantes > 0}>
          <summary><Ico i={Bell} /> {nImportantes ? `${nImportantes} ${nImportantes === 1 ? 'vehículo' : 'vehículos'} con datos importantes por completar` : `${avisos.length} con detalles por completar`}</summary>
          <Pendientes lista={avisos} titulo="Complétalos aquí mismo" textoAbrir={() => 'Abrir ficha'} abrir={(p) => irA(p.placa)}
            completar={(p, campo, valor) => {
              const u = todas.find((x) => x.placa === p.placa)
              const c = u && completarUnidad(u, campo, valor)
              if (c) { cambiar(p.placa, c, true); setAviso(`${CAMPOS_PENDIENTE[campo].nombre} de ${p.nombre} guardado (también en AutoPublicador)`) }
            }} />
        </details>
      )}
      {/* Carros y motos por separado (el patio vende sobre todo carros): el PDF sale con lo que se ve aquí */}
      {todas.some((u) => esMoto(u)) && (
        <div className="pestanas tipo-vehiculo" role="radiogroup" aria-label="Tipo de vehículo">
          {([['todos', 'Todos', todas.length], ['carros', 'Carros', todas.filter((u) => !esMoto(u)).length], ['motos', 'Motos', todas.filter((u) => esMoto(u)).length]] as const).map(([v, n, c]) => (
            <button key={v} type="button" role="radio" aria-checked={(filtro.tipo ?? 'todos') === v} className={`pestana${(filtro.tipo ?? 'todos') === v ? ' activa' : ''}`} onClick={() => f({ tipo: v })}>{n} <small>{c}</small></button>
          ))}
        </div>
      )}
      <div className="filtros">
        <label className="campo buscar"><span>Buscar marca o modelo</span><input className="entrada" type="search" value={filtro.texto} onChange={(e) => f({ texto: e.target.value })} placeholder="Chevrolet, Corsa…" /></label>
        <label className="campo"><span>Precio desde</span><input className="entrada" inputMode="numeric" value={filtro.desde} onChange={(e) => f({ desde: e.target.value })} placeholder="$" /></label>
        <label className="campo"><span>Precio hasta</span><input className="entrada" inputMode="numeric" value={filtro.hasta} onChange={(e) => f({ hasta: e.target.value })} placeholder="$" /></label>
        <label className="campo"><span>Año desde</span><input className="entrada" inputMode="numeric" value={filtro.anioDesde} onChange={(e) => f({ anioDesde: e.target.value.replace(/\D/g, '').slice(0, 4) })} placeholder="2000" /></label>
        <label className="campo"><span>Ordenar</span>
          <select className="entrada" value={orden} onChange={(e) => setOrden(e.target.value as Orden)}>
            <option value="precio">Menor precio</option><option value="precio-desc">Mayor precio</option>
            <option value="anio">Más nuevo</option><option value="marca">Marca A–Z</option>
          </select>
        </label>
      </div>
      <div className="opciones-filtro">
        <label className="opcion-cat"><input type="checkbox" checked={filtro.sinDeudas} onChange={(e) => f({ sinDeudas: e.target.checked })} /> Solo sin valores pendientes</label>
        <label className="opcion-cat"><input type="checkbox" checked={filtro.verNoDisponibles} onChange={(e) => f({ verNoDisponibles: e.target.checked })} /> Mostrar reservados y vendidos</label>
      </div>
      <div className="barra-seleccion">
        <span><strong>{marcados}</strong> de {ofrecidos.length} en el PDF</span>
        <button type="button" className="boton secundario" onClick={() => setSeleccion((s) => [...new Set([...s, ...ofrecidos.map((u) => u.placa)])])}>Todos</button>
        <button type="button" className="boton secundario" onClick={() => setSeleccion((s) => s.filter((p) => !visibles.some((u) => u.placa === p)))}>Ninguno</button>
      </div>
      <ul className="inventario">
        {enLista.map((u) => (
          <ItemInventario key={u.placa} u={u} fotos={fotos[u.placa] ?? []} porSubir={porSubir.includes(u.placa)} servidorAnterior={servidorAnterior} elegido={seOfrece(u) && seleccion.includes(u.placa)} abierta={abierta === u.placa}
            alElegir={(v) => setSeleccion((s) => (v ? [...s, u.placa] : s.filter((x) => x !== u.placa)))}
            alAbrir={() => setAbierta(abierta === u.placa ? '' : u.placa)} cambiar={(c, i) => cambiar(u.placa, c, i)} quitar={() => quitar(u.placa)}
            repo={repo} alFotos={(l) => setFotos((x) => ({ ...x, [u.placa]: l }))} setAviso={setAviso} detenidas={detenidas} />
        ))}
      </ul>
      {!enLista.length && <p className="ayuda">Ningún vehículo cumple el filtro.</p>}
    </section>
  )
}

function ItemInventario({ u, fotos, porSubir, servidorAnterior, elegido, abierta, alElegir, alAbrir, cambiar, quitar, repo, alFotos, setAviso, detenidas }: {
  detenidas: Detenidas
  u: Unidad; fotos: Foto[]; porSubir: boolean; servidorAnterior: boolean; elegido: boolean; abierta: boolean; alElegir: (v: boolean) => void; alAbrir: () => void; cambiar: (c: Partial<Unidad>, inmediato?: boolean) => void
  quitar: () => void; repo: Repositorio; alFotos: (l: Foto[]) => void; setAviso: (s: string) => void
}) {
  const c = cuentasDe(u)
  const alertas = alertasDe(u)
  const faltan = faltantesDe(u)
  const mk = resumenMarketplace(fotos)
  const preparando = mk && mk.pendientes > 0 && fotos.some((f) => f.procesada) ? `${mk.listas + mk.errores}/${fotos.length}` : ''
  const [reintentando, setReintentando] = useState(false)
  const reintentar = async () => {
    setReintentando(true)
    try { cambiar(await consultarUnidad(u.placa, true), true) } catch (e) { cambiar({ error: (e as Error).message }, true) }
    setReintentando(false)
  }
  return (
    <li className={`item-inventario${seOfrece(u) ? '' : ' no-disponible'}${abierta ? ' abierta' : ''}`}>
      <div className="item-fila">
        <input type="checkbox" checked={elegido} disabled={!seOfrece(u)} onChange={(e) => alElegir(e.target.checked)} aria-label={`Incluir ${u.placa} en el catálogo`} />
        <button type="button" className="item-resumen" onClick={alAbrir} aria-expanded={abierta}>
          <span className={`item-miniatura${fotos[0] ? '' : ' vacia'}`}>{fotos[0] ? <FotoServidor src={fotos[0].url} alt="" lado={MINIATURA} perezosa encuadre={fotos[0].encuadre} ancho={fotos[0].ancho} alto={fotos[0].alto} /> : <Ico i={Camera} />}</span>
          <span className="item-texto">
            <span className="item-nombre">{u.consulta || u.manual?.marca || u.manual?.modelo ? nombreCorto(u) : u.error ? 'No se pudo consultar' : 'Consultando…'}</span>
            <span className="item-etiquetas">
              <span className="chapa">{u.placa}</span>
              {c.consultado && <span className={`item-deuda${c.pendientes > 0 ? ' con' : ''}`}>{c.pendientes > 0 ? `${u.deudas === 'incluidas' ? 'Incluye' : '+'} ${dinero(c.pendientes)}` : 'Sin deudas'}</span>}
              {fotos.length > 0 && <span className="item-chip">{fotos.length} {fotos.length === 1 ? 'foto' : 'fotos'}</span>}
              {preparando && <span className="item-chip preparando" title={detenidas?.texto ?? 'El servidor está mejorando sus fotos'}>{!detenidas && <span className="giro" aria-hidden="true" />}{detenidas?.titulo ?? 'Mejorando fotos'} {preparando}</span>}
              {porSubir && <span className="item-por-subir" title="Cambios guardados en este teléfono que aún no llegan al servidor"><Ico i={CloudUpload} /> Por subir</span>}
              {!seOfrece(u) && <span className={`item-estado ${u.estado}`}>{u.estado === 'vendido' ? 'Vendido' : 'Reservado'}</span>}
              {alertas.length > 0 && <span className="item-alerta" title={alertas.join('\n')}><Ico i={TriangleAlert} /> {alertas.length}</span>}
              {(u.consulta || u.error) && faltan.length > 0 && <span className="item-falta" title={`Falta: ${faltan.join(', ')}`}>Faltan {faltan.length} {faltan.length === 1 ? 'dato' : 'datos'}</span>}
            </span>
          </span>
          <span className={`item-precio${u.precio > 0 ? '' : ' pendiente'}`}>
            {(u.precioAnterior ?? 0) > u.precio && u.precio > 0 && <s className="item-antes">{precio(u.precioAnterior!)}</s>}
            {precioVenta(u.precio)}
          </span>
        </button>
      </div>
      {u.error && <p className="aviso error item-aviso">{u.error} <button type="button" className="boton secundario" disabled={reintentando} onClick={() => void reintentar()}>{reintentando ? 'Consultando…' : 'Reintentar'}</button></p>}
      {abierta && <p className="fila"><a className="boton principal" href={`../?placa=${u.placa}`}>Títulos y descripciones para publicar</a></p>}
      {abierta && (
        <EditorUnidad u={u} cambiar={cambiar} quitar={quitar} reintentar={reintentar} reintentando={reintentando} alertas={alertas} porSubir={porSubir} servidorAnterior={servidorAnterior}>
          <GestorFotos placa={u.placa} fotos={fotos} detenidas={detenidas} repo={repo} alFotos={alFotos} setAviso={setAviso} />
        </EditorUnidad>
      )}
    </li>
  )
}

function EditorUnidad({ u, cambiar, quitar, reintentar, reintentando, alertas, porSubir, servidorAnterior, children }: {
  u: Unidad; cambiar: (c: Partial<Unidad>, inmediato?: boolean) => void; quitar: () => void; reintentar: () => Promise<void>; reintentando: boolean; alertas: string[]; porSubir: boolean; servidorAnterior: boolean; children: ReactNode
}) {
  // Mientras se escribe, el campo muestra lo escrito; si no, el precio vigente (que puede cambiar desde AutoPublicador u otro teléfono)
  const [precioTxt, setPrecioTxt] = useState<string | null>(null)
  const precioBase = useRef(u.precio)
  const fuentes = fuentesDe(u)
  const oficiales = oficialesDe(u)
  const faltan = faltantesDe(u)
  const esAdmin = useEsAdmin()
  const conServidor = !!configServidor()
  const kmRtv = kilometraje(u.amt).ultima // el de la última revisión técnica (AMT): la ficha lo usa si no se escribe otro
  const entrada = (campo: 'version' | 'kilometraje' | 'color', etiqueta: string, ayuda = '') => (
    <label className={`campo${faltan.includes(etiqueta.toLowerCase()) ? ' faltante' : ''}`}><span>{etiqueta}</span><input className="entrada" value={u[campo]} placeholder={ayuda} inputMode={campo === 'kilometraje' ? 'numeric' : undefined} maxLength={LIMITES.caracteresPorDato}
      onChange={(e) => cambiar({ [campo]: campo === 'kilometraje' ? e.target.value.replace(/\D/g, '') : e.target.value })} /></label>
  )
  /** null = volver al dato oficial. Igual al oficial = no es corrección. Vacío se guarda vacío (se puede borrar para reescribir). */
  const corregir = (campo: CampoManual, valor: string | null) => {
    const manual = { ...u.manual }
    if (valor === null || (valor.trim() && valor.trim() === oficiales[campo])) delete manual[campo]; else manual[campo] = valor
    cambiar({ manual })
  }
  return (
    <div className="editor-unidad">
      {alertas.length > 0 && <div className="aviso alertas-unidad"><strong>Solo para ti (no sale en el PDF):</strong><ul>{alertas.map((a) => <li key={a}>{a}</li>)}</ul></div>}
      {faltan.length > 0 && <p className="aviso faltan-unidad">Las fuentes oficiales no trajeron: <strong>{faltan.join(', ')}</strong>. Complétalos abajo y saldrán en el PDF y en AutoPublicador.</p>}
      {children}
      <div className="campos-unidad">
        <label className="campo"><span>Precio</span>
          <input className="entrada" inputMode="decimal" aria-label="Precio" value={precioTxt ?? String(u.precio)} aria-invalid={!!problemaPrecio(precioTxt ?? '')}
            aria-describedby={problemaPrecio(precioTxt ?? '') ? `precio-mal-${u.placa}` : undefined}
            onFocus={() => { precioBase.current = u.precio; setPrecioTxt(String(u.precio)) }} onBlur={() => { if (!problemaPrecio(precioTxt ?? '')) setPrecioTxt(null) }}
            onChange={(e) => {
              setPrecioTxt(e.target.value)
              const n = precioDeTexto(e.target.value)
              // Con un error de dedo no se guarda nada: el precio anterior sigue en el catálogo, el PDF y el equipo
              if (n > 0 && !problemaPrecio(e.target.value)) cambiar({ precio: n, precioAnterior: precioAnteriorTras(n, precioBase.current, u.precioAnterior) || undefined })
            }} />
          {problemaPrecio(precioTxt ?? '') && <small className="error" id={`precio-mal-${u.placa}`} role="alert">{problemaPrecio(precioTxt ?? '')} Sigue el precio de ${u.precio.toLocaleString('es-EC')}.</small>}
        </label>
        <label className="campo"><span>Precio anterior</span>
          <input className="entrada" inputMode="decimal" aria-label="Precio anterior" value={u.precioAnterior ? String(u.precioAnterior) : ''} placeholder="Solo si bajó"
            onChange={(e) => { const n = precioDeTexto(e.target.value); cambiar({ precioAnterior: n > 0 ? n : undefined }) }} />
        </label>
        {entrada('kilometraje', 'Kilometraje', kmRtv ? odometroDe(u) ? `${kmRtv.km.toLocaleString('es-EC')} (RTV ${fecha(kmRtv.fecha)}): se usa ese` : 'Escribe el del tablero' : '150000')}
        {entrada('color', 'Color')}
        {entrada('version', 'Versión', versionDe(u))}
        {/* Una moto con placa es a gasolina y su caja no se pregunta: sin transmisión ni combustible */}
        {!esMoto(u, oficiales) && <>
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
        </>}
        <label className="campo"><span>Estado</span>
          <select className="entrada" value={u.estado} onChange={(e) => cambiar({ estado: e.target.value as Unidad['estado'] }, true)}>
            <option value="disponible">Disponible</option><option value="reservado">Reservado</option><option value="vendido">Vendido</option>
          </select>
        </label>
        {u.estado === 'vendido' && (
          <div className="decir-vendido">
            <label className="opcion-cat"><input type="checkbox" checked={u.decirVendido} aria-describedby={`decir-vendido-${u.placa}`} onChange={(e) => cambiar({ decirVendido: e.target.checked }, true)} /> Se les puede decir a los clientes que se vendió</label>
            <p className="ayuda" id={`decir-vendido-${u.placa}`}>Sin marcar, Órbita les dice que está reservado</p>
            {porSubir && <p className="aviso" role="status">{servidorAnterior
              ? 'Aún no se guardó en el servidor del negocio: es de una versión anterior y hay que actualizarlo. Tu cambio espera en este teléfono y se envía solo cuando se actualice.'
              : 'Aún no llega al servidor del negocio: espera en este teléfono y se envía solo. Hasta entonces, Órbita no lo sabe.'}</p>}
          </div>
        )}
      </div>
      {(kmRtv || u.amt?.vehiculo?.chasis || u.amt?.vehiculo?.motor) && (
        <p className="ayuda">{[kmRtv && `Último kilometraje registrado: ${kmRtv.km.toLocaleString('es-EC')} km en la revisión técnica del ${fecha(kmRtv.fecha)}${u.kilometraje ? '' : odometroDe(u) ? ' (sale así en la ficha si no escribes otro)' : ' (no se muestra al cliente: el registro oficial sube y baja)'}`,
          u.amt?.vehiculo?.chasis && `Chasis ${u.amt.vehiculo.chasis}`, u.amt?.vehiculo?.motor && `Motor n.º ${u.amt.vehiculo.motor}`].filter(Boolean).join(' · ')}
          {(u.amt?.vehiculo?.chasis || u.amt?.vehiculo?.motor) && ' (la AMT solo muestra el inicio y el final).'}</p>
      )}
      {(u.precioAnterior ?? 0) > u.precio && <p className="aviso ok"><Ico i={TrendingDown} /> Bajó de precio: antes {precio(u.precioAnterior!)}, ahora {precio(u.precio)}. Sale así en el PDF, en WhatsApp y en las publicaciones de esta placa.</p>}
      <fieldset className="campo ficha-unidad">
        <legend>Ficha técnica: revisa, completa o corrige</legend>
        <div className="campos-unidad">
          {camposDe(u, oficiales).map((x) => {
            const valor = valorFicha(u, x.campo, oficiales)
            const tocado = !!u.manual && x.campo in u.manual
            const corregido = !!u.manual?.[x.campo]?.trim()
            return (
              <label key={x.campo} className={`campo${!valor ? ' faltante' : ''}`}>
                <span>
                  {x.nombre} {corregido ? <em className="origen manual">tuyo</em> : oficiales[x.campo] ? <em className="origen sri">oficial</em> : <em className="origen falta">falta</em>}
                  {tocado && oficiales[x.campo] && <button type="button" className="enlace restaurar" onClick={(e) => { e.preventDefault(); corregir(x.campo, null) }}><Ico i={RotateCcw} /> Oficial</button>}
                </span>
                {/* Se ve el dato que ya hay (oficial o tuyo) y se corrige ahí mismo */}
                <input className="entrada" value={tocado ? u.manual![x.campo] ?? '' : oficiales[x.campo]} inputMode={x.numerico ? 'numeric' : undefined} maxLength={LIMITES.caracteresPorDato} aria-label={`Corregir ${x.nombre.toLowerCase()}`}
                  placeholder={x.ayuda} onChange={(e) => corregir(x.campo, x.numerico ? e.target.value.replace(/\D/g, '') : e.target.value)}
                  onBlur={() => { if (tocado && !u.manual![x.campo]?.trim()) corregir(x.campo, null) }} />
                {corregido && x.campo === 'cilindraje' && <small className="ayuda">En el PDF: {valor || '—'}</small>}
              </label>
            )
          })}
        </div>
        <p className="ayuda">Cada cambio se guarda al instante y llega a AutoPublicador y a las publicaciones de esta placa. «Oficial» vuelve al dato de las fuentes.</p>
      </fieldset>
      <fieldset className="campo opciones-unidad">
        <legend>Valores pendientes en el SRI</legend>
        <label className="opcion-cat"><input type="radio" checked={u.deudas === 'aparte'} onChange={() => cambiar({ deudas: 'aparte' }, true)} /> Los paga el comprador aparte</label>
        <label className="opcion-cat"><input type="radio" checked={u.deudas === 'incluidas'} onChange={() => cambiar({ deudas: 'incluidas' }, true)} /> El precio ya los incluye</label>
        <label className="opcion-cat"><input type="checkbox" checked={u.negociable} onChange={(e) => cambiar({ negociable: e.target.checked }, true)} /> Precio negociable</label>
      </fieldset>
      <label className="campo"><span>Puntos a favor (uno por línea, salen en «Por qué este precio»)</span>
        <textarea className="entrada" rows={3} maxLength={LIMITES.caracteresDestacados} value={u.destacados} onChange={(e) => cambiar({ destacados: e.target.value })} placeholder={'Llantas nuevas\nRecién afinado'} />
      </label>
      <ParaContestar u={u} cambiar={cambiar} />
      <p className="ayuda">Datos oficiales: {fuentes.length ? listaFuentes(fuentes) : 'sin consultar'}{u.consulta ? ` · ${new Date(u.consulta.consultado).toLocaleDateString('es-EC')}` : ''}</p>
      <div className="fila botones">
        <button type="button" className="boton secundario" disabled={reintentando} onClick={() => void reintentar()}>{reintentando ? 'Consultando…' : 'Actualizar datos oficiales'}</button>
        {esAdmin && <button type="button" className="boton peligro" onClick={() => { if (confirm(configServidor() ? `¿Quitar ${u.placa} del catálogo? Queda 30 días en «Quitados» con sus fotos, por si hay que devolverlo.` : `¿Quitar ${u.placa} del catálogo con sus fotos? En este teléfono no se puede deshacer.`)) quitar() }}>Quitar del catálogo</button>}
      </div>
      {esAdmin && conServidor && <MinimoVehiculo placa={u.placa} precioActual={u.precio} />}
      {esAdmin && conServidor && <IngresoVehiculo placa={u.placa} />}
      {esAdmin && conServidor && <HistoriaVehiculo c={configServidor()!} placa={u.placa} version={u.edicion} />}
    </div>
  )
}

/** Lo que un cliente pregunta antes de venir. Órbita lo contesta con esto; lo que quede sin anotar, dice que lo confirma. */
function ParaContestar({ u, cambiar }: { u: Unidad; cambiar: (c: Partial<Unidad>, inmediato?: boolean) => void }) {
  // Una fila recién agregada, sin texto, vive solo aquí: al servidor van las que ya dicen algo
  const conTexto = (l: Detalle[]) => l.filter((d) => d.texto.trim())
  const [filas, setFilas] = useState<Detalle[]>(u.detalles)
  const guardados = JSON.stringify(u.detalles)
  useEffect(() => { setFilas((f) => (JSON.stringify(conTexto(f)) === guardados ? f : JSON.parse(guardados) as Detalle[])) }, [guardados])
  const poner = (l: Detalle[], inmediato = false) => { setFilas(l); if (JSON.stringify(conTexto(l)) !== guardados) cambiar({ detalles: conTexto(l) }, inmediato) }
  const anotados = [u.aire, u.visita, u.pruebaManejo, u.soloContado].filter(Boolean).length + u.detalles.length
  const elegir = (campo: 'aire' | 'visita' | 'pruebaManejo' | 'soloContado', etiqueta: string, opciones: [string, string][], siempre = '') => (
    <label className="campo"><span>{etiqueta}</span>
      <select className="entrada" value={u[campo] || siempre} onChange={(e) => cambiar({ [campo]: e.target.value }, true)}>
        {!siempre && <option value="">Sin anotar</option>}{opciones.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
      </select>
    </label>
  )
  return (
    <details className="para-contestar">
      <summary>Para contestar a los clientes <small>{anotados ? `${anotados} ${anotados === 1 ? 'dato anotado' : 'datos anotados'}` : 'sin anotar'}</small></summary>
      <p className="ayuda">Lo usa Órbita por WhatsApp. No sale en el PDF ni en el anuncio. La prueba de manejo vale «Sí» mientras no la cambies. Lo demás que dejes sin anotar, Órbita dice que lo confirma.</p>
      <div className="campos-unidad">
        {elegir('aire', '¿Tiene aire acondicionado?', [['funciona', 'Sí, funcionando a toda prueba'], ['mantenimiento', 'Sí, falta mantenimiento y recargar el gas'], ['no', 'No tiene']])}
        {elegir('visita', '¿Se puede ver?', [['patio', 'Sí, en el patio'], ['cita', 'Solo con cita'], ['no', 'Todavía no']])}
        {elegir('pruebaManejo', '¿Prueba de manejo?', [['si', 'Sí'], ['no', 'No']], 'si')}
        {elegir('soloContado', '¿Solo de contado?', [['si', 'Sí: sin tarjeta ni otro vehículo'], ['no', 'No']])}
      </div>
      <strong>Detalles de su estado</strong>
      <ul className="lista-detalles">
        {filas.map((d, i) => (
          <li key={i}>
            <select className="entrada" aria-label={`Tipo del detalle ${i + 1}`} value={d.tipo} onChange={(e) => poner(filas.map((x, n) => (n === i ? { ...x, tipo: e.target.value as TipoDetalle } : x)), true)}>
              {(Object.keys(NOMBRE_DETALLE) as TipoDetalle[]).map((t) => <option key={t} value={t}>{NOMBRE_DETALLE[t]}</option>)}
            </select>
            <input className="entrada" aria-label={`Detalle ${i + 1}`} value={d.texto} maxLength={LIMITES.caracteresPorDato} placeholder="Rayón en la puerta derecha" onChange={(e) => poner(filas.map((x, n) => (n === i ? { ...x, texto: e.target.value } : x)))} />
            <button type="button" className="boton secundario" aria-label={`Quitar el detalle ${i + 1}`} onClick={() => poner(filas.filter((_, n) => n !== i), true)}><Ico i={X} /></button>
          </li>
        ))}
      </ul>
      <button type="button" className="boton secundario" disabled={filas.length >= contrato.atencion.maximoDetalles || filas.some((d) => !d.texto.trim())} onClick={() => poner([...filas, { tipo: 'pintura', texto: '' }])}>＋ Agregar detalle</button>
    </details>
  )
}

/** Fotos del vehículo: la primera es la principal (portada de su ficha); las demás van a su hoja de fotos. */
function GestorFotos({ placa, fotos, repo, alFotos, setAviso, detenidas }: { placa: string; fotos: Foto[]; detenidas: Detenidas; repo: Repositorio; alFotos: (l: Foto[]) => void; setAviso: (s: string) => void }) {
  const [subiendo, setSubiendo] = useState('')
  const fuera = useFotosFuera()
  const fueraAqui = fotos.filter((f) => fuera[placa]?.includes(f.id)).length
  const [bajando, setBajando] = useState(false)
  const mk = resumenMarketplace(fotos)
  const [originales, setOriginales] = useState(false)
  const ahora = fotos.map((f) => (f.procesada?.estado === 'pendiente' ? f.procesada.progreso : undefined)).find(Boolean)
  async function bajarZip() {
    if (!repo.zipMarketplace) return
    setBajando(true)
    try {
      const z = await repo.zipMarketplace(placa)
      const r = await entregarArchivo(z.blob, z.nombre, false, 'application/zip')
      if (r !== 'cancelado') setAviso(`Listo: ${z.nombre} con ${z.listas} ${z.listas === 1 ? 'foto' : 'fotos'} para Marketplace${z.pendientes ? ` (${z.pendientes} aún se preparan: no van)` : ''}.`)
    } catch (e) { setAviso(`No se pudo descargar: ${(e as Error).message}`) } finally { setBajando(false) }
  }
  async function subir(archivos: FileList | null) {
    const lista = [...(archivos ?? [])].filter((a) => a.type.startsWith('image/'))
    if (!lista.length) return
    const libres = MAX_FOTOS - fotos.length
    if (lista.length > libres) setAviso(`Se agregan ${Math.max(0, libres)} de ${lista.length}: máximo ${MAX_FOTOS} fotos por vehículo.`)
    setSubiendo(`Subiendo ${Math.min(lista.length, libres)} ${lista.length === 1 ? 'foto' : 'fotos'}…`)
    const ilegibles: string[] = []
    try {
      alFotos(await repo.subirFotos(placa, lista.slice(0, Math.max(0, libres)), (a) => ilegibles.push((a as File).name)))
      if (ilegibles.length) setAviso(`${ilegibles.length === 1 ? '1 foto no se pudo leer y no se agregó' : `${ilegibles.length} fotos no se pudieron leer y no se agregaron`} (${ilegibles.join(', ')}): ábrela${ilegibles.length === 1 ? '' : 's'} en la galería para ver si está${ilegibles.length === 1 ? '' : 'n'} dañada${ilegibles.length === 1 ? '' : 's'} o sin descargar. Las demás sí se agregaron.`)
    } catch (e) { setAviso(`No se pudieron subir las fotos: ${(e as Error).message}`) } finally { setSubiendo('') }
  }
  const mover = async (i: number, a: number) => {
    const ids = fotos.map((f) => f.id)
    const [x] = ids.splice(i, 1)
    ids.splice(a, 0, x)
    alFotos(ids.map((id) => fotos.find((f) => f.id === id)!)) // al instante en pantalla
    try { alFotos(await repo.ordenarFotos(placa, ids)) } catch (e) { setAviso((e as Error).message) }
  }
  return (
    <section className="gestor-fotos" aria-label={`Fotos de ${placa}`}>
      <div className="titulo-seccion">
        <strong>Fotos <small>({fotos.length}/{MAX_FOTOS})</small></strong>
        <label className={`boton principal archivo${subiendo || fotos.length >= MAX_FOTOS ? ' deshabilitado' : ''}`}>{subiendo || '＋ Agregar fotos'}
          <input type="file" accept="image/*" multiple disabled={!!subiendo || fotos.length >= MAX_FOTOS} onChange={(e) => { void subir(e.target.files); e.target.value = '' }} />
        </label>
      </div>
      {fotos.length > 0 && (
        <p className="ayuda estado-fotos">{fotos.some((f) => f.estado === 'local')
          ? 'Guardadas solo en este teléfono (conéctate al servidor del negocio para compartirlas).'
          : fotos.some((f) => f.estado === 'pendiente' || f.estado === 'subiendo')
            ? 'Las marcadas «Por subir» están guardadas en este teléfono y se envían solas al servidor; las demás ya llegaron y están verificadas.'
            : 'Todas recibidas por el servidor y verificadas: tu equipo las ve.'}
          {' '}Las fotos son del equipo: con «En mi PDF» eliges cuáles salen en TU catálogo sin quitárselas a nadie{fueraAqui ? ` (${fueraAqui} fuera de tu PDF)` : ''}.</p>
      )}
      {mk && (
        <div className="marketplace-fotos">
          <p className="ayuda">Para Marketplace: <strong>{mk.listas} de {fotos.length} listas</strong>.
            {mk.pendientes ? ' El servidor mejora las demás solo; puedes cerrar la app o publicar mientras tanto.' : ''}
            {mk.visibles ? ` ${mk.visibles} ${mk.visibles === 1 ? 'persona' : 'personas'} sin borrar por seguridad: mira abajo dónde y por qué.` : ''}</p>
          <ul className="conteo-fotos">
            {mk.listas > mk.porRevisar && <li className="listas">{mk.listas - mk.porRevisar} {mk.listas - mk.porRevisar === 1 ? 'mejorada' : 'mejoradas'}</li>}
            {mk.porRevisar > 0 && <li className="revisar">{mk.porRevisar} por revisar</li>}
            {mk.pendientes > 0 && <li>{mk.pendientes} {mk.pendientes === 1 ? 'pendiente' : 'pendientes'}</li>}
            {mk.errores > 0 && <li className="con-error">{mk.errores} sin preparar</li>}
          </ul>
          {mk.pendientes > 0 && <progress className="barra-fotos" max={fotos.length} value={mk.listas + mk.errores} aria-label={`${mk.listas + mk.errores} de ${fotos.length} fotos terminadas`} />}
          {mk.pendientes > 0 && (detenidas ? <p className={`progreso-fotos en-pausa${detenidas.grave ? ' grave' : ''}`} role="status"><strong>{detenidas.titulo}.</strong> {detenidas.texto}.</p>
            : ahora && <p className="progreso-fotos" role="status"><span className="giro" aria-hidden="true" />{textoProgreso(ahora)}</p>)}
          <button type="button" className="boton secundario" disabled={bajando || !mk.listas || !repo.zipMarketplace} onClick={() => void bajarZip()}>
            <Ico i={Download} /> {bajando ? 'Preparando el ZIP…' : `Descargar para Marketplace (${mk.listas})`}</button>
          {mk.listas > 0 && <button type="button" className="boton secundario" aria-pressed={originales} onClick={() => setOriginales((x) => !x)}>{originales ? 'Ver mejoradas' : 'Ver originales'}</button>}
        </div>
      )}
      {fotos.length === 0 ? <p className="ayuda">Elige varias a la vez. La primera es la principal de la ficha; las demás forman la hoja de fotos del PDF.</p> : (
        <ol className="miniaturas">
          {fotos.map((f, i) => (
            <li key={f.id} className={`${i === 0 ? 'principal' : ''}${fuera[placa]?.includes(f.id) ? ' fuera-de-mi-pdf' : ''}`}>
              <Miniatura f={f} alt={`Foto ${i + 1}`} original={originales} />
              {i === 0 && <span className="marca-principal"><Ico i={Star} /> Principal</span>}
              {(f.estado === 'pendiente' || f.estado === 'subiendo') && <span className={`estado-foto ${f.estado}`}>{f.estado === 'subiendo' ? 'Subiendo…' : 'Por subir'}</span>}
              {f.procesada && <MarcaMarketplace p={f.procesada} />}
              <div className="acciones-foto">
                {i > 0 && <button type="button" onClick={() => void mover(i, 0)} title="Hacer principal" aria-label="Hacer principal"><Ico i={Star} /></button>}
                {i > 0 && <button type="button" onClick={() => void mover(i, i - 1)} title="Antes" aria-label="Mover antes">←</button>}
                {i < fotos.length - 1 && <button type="button" onClick={() => void mover(i, i + 1)} title="Después" aria-label="Mover después">→</button>}
                <button type="button" aria-pressed={!fuera[placa]?.includes(f.id)} onClick={() => alternarEnMiPdf(placa, f.id)}
                  title={fuera[placa]?.includes(f.id) ? 'Fuera de mi PDF: tocar para incluirla' : 'En mi PDF: tocar para dejarla fuera'} aria-label={fuera[placa]?.includes(f.id) ? 'Incluir en mi PDF' : 'Dejar fuera de mi PDF'}>
                  <Ico i={fuera[placa]?.includes(f.id) ? EyeOff : Eye} /></button>
                <button type="button" onClick={async () => { if (!confirm('¿Quitar esta foto del vehículo para TODO el equipo? (Para que no salga solo en tu PDF, usa el ojo)')) return; try { alFotos(await repo.borrarFoto(placa, f.id)) } catch (e) { setAviso((e as Error).message) } }} title="Quitar para todos" aria-label="Quitar foto"><Ico i={X} /></button>
              </div>
            </li>
          ))}
        </ol>
      )}
      <PorRevisar fotos={fotos} />
    </section>
  )
}

/** La original y, encima, la versión mejorada en cuanto terminó de llegar (cambia sola, sin dejar un hueco blanco). */
function Miniatura({ f, alt, original }: { f: Foto; alt: string; original: boolean }) {
  const mejorada = f.procesada?.estado === 'lista' && !original ? f.procesada.url : ''
  const [fallo, setFallo] = useState('')
  return (
    <>
      <FotoServidor src={f.url} alt={alt} lado={MINIATURA} perezosa encuadre={f.encuadre} ancho={f.ancho} alto={f.alto} />
      {mejorada && fallo !== mejorada && <span className="foto-mejorada" key={mejorada}><FotoServidor src={mejorada} alt="" lado={MINIATURA} alFallar={() => setFallo(mejorada)} /></span>}
    </>
  )
}

const textoProgreso = (p: ProgresoFoto) => `${p.texto}${p.pasada ? ` (búsqueda ${p.pasada})` : ''}…`

/** Lo que el servidor no quiso tocar: cada persona marcada sobre la foto final, con el motivo. Así revisar es mirar un
 *  recuadro y decidir, no buscar a ciegas. */
function PorRevisar({ fotos }: { fotos: Foto[] }) {
  const lista = fotos.flatMap((f, i) => (f.procesada?.estado === 'lista' && f.procesada.revisar?.length ? [{ f, n: i + 1, p: f.procesada, motivos: f.procesada.revisar }] : []))
  if (!lista.length) return null
  return (
    <details className="por-revisar">
      <summary>Por revisar ({lista.length} {lista.length === 1 ? 'foto' : 'fotos'})</summary>
      {/* El motivo dice la verdad: sin el borrado instalado en el servidor no se intentó nada (no es que borrar dañara algo) */}
      <p className="ayuda">{lista.every(({ motivos }) => motivos.every((m) => m.motivo === 'sinModelo'))
        ? 'El borrado automático de personas aún no está activado en el servidor del negocio: por eso siguen en la foto. Si molestan, usa otra foto o vuelve a tomarla.'
        : 'Estas personas siguen en la foto porque borrarlas podía dañar el vehículo o dejar una marca. Si molestan, usa otra foto o vuelve a tomarla.'}</p>
      <div className="lista-revisar">
        {lista.map(({ f, n, p, motivos }) => (
          <figure key={f.id}>
            <a href={p.url} target="_blank" rel="noreferrer" className="foto-revisar">
              <img src={p.url} alt={`Foto ${n} para Marketplace`} loading="lazy" />
              {motivos.map((m, i) => m.caja && (
                <span key={i} className="caja-revisar" style={{ left: `${m.caja[0] * 100}%`, top: `${m.caja[1] * 100}%`, width: `${m.caja[2] * 100}%`, height: `${m.caja[3] * 100}%` }}><b>{i + 1}</b></span>
              ))}
            </a>
            <figcaption><strong>Foto {n}</strong><ol>{motivos.map((m, i) => <li key={i}>{m.texto}</li>)}</ol></figcaption>
          </figure>
        ))}
      </div>
    </details>
  )
}

function MarcaMarketplace({ p }: { p: NonNullable<Foto['procesada']> }) {
  if (p.estado === 'pendiente') return p.progreso
    ? <span className="marca-marketplace preparando activa" title="Lo que el servidor está haciendo ahora con esta foto"><span className="giro" aria-hidden="true" />{textoProgreso(p.progreso)}</span>
    : <span className="marca-marketplace preparando" title="Espera su turno: el servidor prepara las fotos de una en una">{p.actualizando ? 'Se actualizará' : 'En espera'}</span>
  if (p.estado === 'error') return <span className="marca-marketplace con-error" title={p.error}>No se pudo preparar</span>
  const detalle = [p.recortada ? 'encuadrada' : 'completa', p.personasQuitadas ? `${p.personasQuitadas} persona(s) borrada(s)` : '',
    p.personasFuera ? `${p.personasFuera} persona(s) fuera del encuadre` : '', p.revisar?.length ? p.revisar.map((m) => m.texto).join('; ') : p.personasVisibles ? `${p.personasVisibles} persona(s) sin borrar por seguridad` : ''].filter(Boolean).join(', ')
  return <a className={`marca-marketplace lista${p.personasVisibles ? ' revisar' : ''}`} href={p.url} target="_blank" rel="noreferrer" title={`Lista para Marketplace: ${detalle}. Tocar para verla.`}>
    {p.personasVisibles ? 'Revisar' : 'Marketplace ✓'}</a>
}

const segundos = (ms: number) => `${(ms / 1000).toLocaleString('es-EC', { maximumFractionDigits: ms < 1000 ? 2 : 1 })} s`

/** Aviso a la vista: una carpeta compartida llegó, pero no se sabe de qué vehículo es (antes solo se veía al abrir «Fotos automáticas»). */
function AvisosDelServidor({ repo }: { repo: Repositorio }) {
  const [a, setA] = useState<Automatizacion | null>(null)
  const esAdmin = useEsAdmin()
  const lista = carpetasEnEspera(a?.entrada)
  useEffect(() => {
    let vivo = true
    const mirar = () => { if (!document.hidden) void repo.automatizacion?.().then((x) => { if (vivo) setA(x) }, () => {}) } // sin conexión ya avisa otro
    mirar()
    const reloj = window.setInterval(mirar, 60000)
    document.addEventListener('visibilitychange', mirar)
    return () => { vivo = false; clearInterval(reloj); document.removeEventListener('visibilitychange', mirar) }
  }, [repo])
  return (
    <>
      {lista.length > 0 && (
        <div className="aviso carpetas-detenidas" role="status">
          <strong>{lista.length === 1 ? 'Una carpeta compartida no entró al catálogo' : `${lista.length} carpetas compartidas no entraron al catálogo`}: falta saber la placa</strong>
          <ul>{lista.map((x) => <li key={x.carpeta}><strong>{x.carpeta}</strong>: {x.motivo}</li>)}</ul>
        </div>
      )}
      {esAdmin && a?.servidor?.estado === 'fallido' && <p className="aviso catalogo-no-rehecho" role="status">{a.servidor.texto}. Mientras tanto lo arma AutoPublicador si lo dejas abierto.</p>}
    </>
  )
}

/** La automatización del servidor: fotos que llegan solas desde la carpeta compartida y se preparan para Marketplace. */
function AutomatizacionVista({ repo }: { repo: Repositorio }) {
  const [a, setA] = useState<Automatizacion | null>(null)
  const [error, setError] = useState('')
  const esAdmin = useEsAdmin()
  const volverAEncender = async () => {
    setError('')
    try { await pedirJson(configServidor()!, '/catalogo/dibujante/encender', { method: 'POST' }); cargar() } catch (e) { setError((e as Error).message) }
  }
  const cargar = () => {
    setError('')
    void repo.automatizacion?.().then(setA, (e: Error) => setError(/404|no existe|Not Found/i.test(e.message)
      ? 'El servidor del negocio todavía no tiene esta función: se actualiza solo en unos minutos.' : `No se pudo leer: ${e.message}`))
  }
  const hora = (t: string | null | undefined) => (t ? new Date(t).toLocaleString('es-EC', { dateStyle: 'short', timeStyle: 'short' }) : '—')
  return (
    <details className="tarjeta automatizacion" onToggle={(e) => { if ((e.target as HTMLDetailsElement).open) cargar() }}>
      <summary>Fotos automáticas</summary>
      <p className="ayuda">Las fotos que se dejan en la carpeta compartida (una carpeta por vehículo; la placa se lee en las fotos o se pone en el nombre) llegan solas al catálogo, y el servidor prepara de cada foto una versión para Marketplace: encuadrada, sin gente alrededor y sin la ubicación. Las originales no se tocan.</p>
      {error && <p className="aviso" role="alert">{error}</p>}
      {a && (<>
        <p><strong>Carpeta compartida:</strong> {a.entrada.activa ? `activa · revisada ${hora(a.entrada.ultimaRevision)}` : 'no configurada (ver android/LEEME.md, «Carpeta compartida»)'}
          {a.entrada.ultimaRecibida ? ` · última foto: ${a.entrada.ultimaRecibida.placa}, ${hora(a.entrada.ultimaRecibida.momento)}` : ''}
          {a.entrada.cuentas.recibida ? ` · ${a.entrada.cuentas.recibida} recibidas` : ''}{a.entrada.cuentas.repetida ? ` · ${a.entrada.cuentas.repetida} repetidas (no se duplicaron)` : ''}</p>
        {a.entrada.ultimoError && <p className="aviso">No se pudo revisar la carpeta: {a.entrada.ultimoError}</p>}
        <p><strong>Para Marketplace:</strong> {a.cadena.activa ? `${a.fotos.listas} listas · ${a.fotos.pendientes} preparándose${a.fotos.errores ? ` · ${a.fotos.errores} con error` : ''}` : 'apagado en este servidor'}</p>
        {a.procesamiento && <p className={fotosDetenidas(a.procesamiento) ? 'aviso' : 'ayuda'}>{a.procesamiento.texto}.{a.procesamiento.ultimaLista ? ` Última terminada: ${hora(a.procesamiento.ultimaLista)}.` : ''}</p>}
        {a.servidor && <p className={a.servidor.solo ? 'ayuda' : 'aviso'}><strong>Catálogo en PDF, fichas y fotos con precio:</strong> {a.servidor.solo ? 'el servidor los rehace solo, sin abrir la app. ' : ''}{a.servidor.texto}{a.servidor.total ? ` (${a.servidor.hechos} de ${a.servidor.total})` : ''}.
          {a.servidor.hecho ? ` Última vez: ${hora(a.servidor.hecho)}.` : ''}
          {esAdmin && a.servidor.estado === 'apagado' && <> <button type="button" className="boton secundario" onClick={() => void volverAEncender()}>Volver a encenderlo</button></>}</p>}
        {a.cache && a.cache.fotos > 0 && <p className="ayuda">Resultados guardados para no repetir trabajo: {a.cache.fotos} fotos ({Math.round((a.cache.bytesFotos + a.cache.bytesOperaciones) / 1048576)} MB).
          {a.cache.primeraVez.msMediana != null ? ` La primera vez, una foto tarda ${segundos(a.cache.primeraVez.msMediana)}` : ''}{a.cache.reutilizadas.msMediana != null ? `; si ya estaba hecha, ${segundos(a.cache.reutilizadas.msMediana)}` : ''}.</p>}
        {a.cadena.activa && <ol className="pasos-cadena">{a.cadena.pasos.map((p) => <li key={p.nombre}>{p.descripcion ?? p.nombre}{p.aviso ? <small> — {p.aviso}</small> : null}</li>)}</ol>}
        {a.entrada.problemas.length > 0 && (<>
          <p><strong>Necesitan atención ({a.entrada.problemas.length}):</strong></p>
          <ul className="problemas-entrada">{a.entrada.problemas.slice(0, 20).map((p) => <li key={p.ruta}><code>{p.ruta}</code>: {p.motivo}{p.detalle ? ` (${p.detalle})` : ''}</li>)}</ul>
        </>)}
        <button type="button" className="boton secundario" onClick={cargar}>Actualizar</button>
      </>)}
    </details>
  )
}

const valorLegible = (v: unknown) => (v === undefined || v === null || v === '' ? '—' : typeof v === 'boolean' ? (v ? 'Sí' : 'No')
  : typeof v === 'string' && /^\d{4}-\d\d-\d\dT/.test(v) ? new Date(v).toLocaleString('es-EC', { dateStyle: 'medium', timeStyle: 'short' })
  : typeof v === 'number' ? v.toLocaleString('es-EC') : Array.isArray(v) ? v.map((d: Partial<Detalle>) => d?.texto ?? '…').join(' · ') || '—' : typeof v === 'object' ? 'datos distintos' : String(v))

/** Otro teléfono cambió los mismos datos mientras este no tenía señal: se elige qué queda en cada dato (nada se pisa solo). */
const QUE_ES: Record<string, string> = { guardar: 'Datos', borrar: 'Quitar del catálogo', foto: 'Foto nueva', borrarFoto: 'Quitar una foto', ordenar: 'Orden de las fotos' }

/** Cambios que el servidor no aceptó: siguen en el teléfono (con su foto) hasta que la persona decide. */
function NoAceptados({ lista, repo }: { lista: NoAceptado[]; repo: Repositorio }) {
  const [ocupado, setOcupado] = useState('')
  const [error, setError] = useState('')
  // Si falla (sin conexión, servidor caído) se dice aquí mismo: antes el botón volvía a quedar igual, sin ninguna señal
  const hacer = async (id: string, f?: (id: string) => Promise<void>) => {
    setOcupado(id); setError('')
    try { await f?.(id) } catch (e) { setError(`No se pudo: ${(e as Error).message}. Revisa la conexión y vuelve a intentar.`) } finally { setOcupado('') }
  }
  return (
    <section className="tarjeta conflictos" aria-labelledby="t-no-aceptados">
      <h2 id="t-no-aceptados">No aceptados por el servidor <small>({lista.length})</small></h2>
      <p className="ayuda">Siguen guardados en este teléfono: nada se borró. Corrige lo que diga el motivo y reintenta, o descártalo si ya no hace falta.</p>
      {error && <p className="aviso" role="alert">{error}</p>}
      {lista.map((x) => (
        <div className="conflicto" key={x.id}>
          <p><span className="chapa">{x.placa}</span> {QUE_ES[x.tipo] ?? x.tipo}: {x.motivo}</p>
          <div className="fila">
            <button type="button" className="boton secundario" disabled={!!ocupado} onClick={() => void hacer(x.id, repo.reintentar)}>Reintentar</button>
            <button type="button" className="boton secundario" disabled={!!ocupado} onClick={() => { if (confirm('¿Descartar este cambio? Se borra de este teléfono.')) void hacer(x.id, repo.descartar) }}>Descartar</button>
          </div>
        </div>
      ))}
    </section>
  )
}

/** Lo quitado del catálogo en los últimos 30 días: se devuelve con sus fotos. */
function Papelera({ repo, setAviso }: { repo: Repositorio; setAviso: (s: string) => void }) {
  const [lista, setLista] = useState<Quitado[] | null>(null)
  const [ocupado, setOcupado] = useState('')
  const cargar = () => { void repo.papelera?.().then(setLista, (e: Error) => setAviso(`No se pudo leer «Quitados»: ${e.message}`)) }
  const devolver = async (q: Quitado) => {
    setOcupado(q.quitado)
    try { await repo.devolver?.(q.placa, q.quitado); setAviso(`${q.placa} volvió al catálogo con sus fotos.`); cargar() }
    catch (e) { setAviso(`No se pudo devolver ${q.placa}: ${(e as Error).message}`) }
    finally { setOcupado('') }
  }
  return (
    <details className="tarjeta papelera" onToggle={(e) => { if ((e.target as HTMLDetailsElement).open) cargar() }}>
      <summary>Quitados (últimos 30 días)</summary>
      {lista === null ? <p className="ayuda">Cargando…</p> : lista.length === 0 ? <p className="ayuda">No hay nada quitado en los últimos 30 días.</p> : (
        <ul className="lista-papelera">
          {lista.map((q) => (
            <li key={`${q.placa}-${q.quitado}`}>
              <span><span className="chapa">{q.placa}</span> {nombreCorto(normalizarUnidad(q.unidad))} · {q.fotos} {q.fotos === 1 ? 'foto' : 'fotos'} · quitado el {new Date(q.quitado).toLocaleDateString('es-EC')}</span>
              <button type="button" className="boton secundario" disabled={!!ocupado} onClick={() => void devolver(q)}>Devolver al catálogo</button>
            </li>
          ))}
        </ul>
      )}
    </details>
  )
}

function Conflictos({ conflictos, repo }: { conflictos: Conflicto[]; repo: Repositorio }) {
  return (
    <section className="tarjeta conflictos" aria-labelledby="t-conflictos">
      <h2 id="t-conflictos">Cambios para revisar <small>({conflictos.length})</small></h2>
      <p className="ayuda">Este teléfono y el servidor tienen valores distintos para el mismo dato (lo cambió otro teléfono u otra pestaña antes de que llegara lo de aquí). Lo que no chocaba ya se combinó solo; aquí eliges solo esos datos.</p>
      {conflictos.map((c) => <ConflictoVehiculo key={c.id} c={c} repo={repo} />)}
    </section>
  )
}

function ConflictoVehiculo({ c, repo }: { c: Conflicto; repo: Repositorio }) {
  const [eleccion, setEleccion] = useState<Record<string, 'servidor' | 'mia'>>(() => Object.fromEntries(c.campos.map((k) => [k, 'servidor'])))
  const [guardando, setGuardando] = useState(false)
  const [error, setError] = useState('')
  const s = (c.servidor ?? {}) as unknown as Record<string, unknown>, m = c.mia as unknown as Record<string, unknown>
  async function resolver(elegida: Unidad | null) {
    setGuardando(true); setError('')
    try { await repo.resolverConflicto?.(c.id, elegida) }
    catch (e) { setError(`No se pudo guardar tu elección: ${(e as Error).message}. Sigue aquí: vuelve a intentar.`) }
    finally { setGuardando(false) }
  }
  const aplicar = () => {
    const base = { ...(c.propuesta ?? c.servidor ?? c.mia) } as unknown as Record<string, unknown>
    for (const k of c.campos) base[k] = eleccion[k] === 'mia' ? m[k] : s[k]
    void resolver(base as unknown as Unidad)
  }
  if (!c.servidor) {
    return (
      <div className="conflicto">
        <p><span className="chapa">{c.placa}</span> Se quitó del catálogo en otro teléfono, pero aquí tenías cambios sin enviar.</p>
        {error && <p className="aviso" role="alert">{error}</p>}
        <div className="fila">
          <button type="button" className="boton principal" disabled={guardando} onClick={() => void resolver({ ...c.mia, edicion: 0 })}>Volver a agregarlo con mis datos</button>
          <button type="button" className="boton secundario" disabled={guardando} onClick={() => void resolver(null)}>Dejarlo quitado</button>
        </div>
      </div>
    )
  }
  return (
    <div className="conflicto">
      <p><span className="chapa">{c.placa}</span> {nombreCorto(c.servidor)}</p>
      {error && <p className="aviso" role="alert">{error}</p>}
      <table className="tabla-conflicto">
        <thead><tr><th>Dato</th><th>En el servidor</th><th>En este teléfono</th></tr></thead>
        <tbody>
          {c.campos.map((k) => (
            <tr key={k}>
              <th scope="row">{NOMBRES_CAMPO[k] ?? k}</th>
              {(['servidor', 'mia'] as const).map((lado) => (
                <td key={lado}>
                  <label className="opcion-cat">
                    <input type="radio" name={`${c.id}-${k}`} checked={eleccion[k] === lado} onChange={() => setEleccion((e) => ({ ...e, [k]: lado }))} />
                    {valorLegible(lado === 'servidor' ? s[k] : m[k])}
                  </label>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="fila">
        <button type="button" className="boton principal" disabled={guardando} onClick={aplicar}>Guardar lo elegido</button>
        <button type="button" className="boton secundario" disabled={guardando} onClick={() => void resolver(null)}>Quedarme con lo del servidor</button>
      </div>
    </div>
  )
}

function Exportar({ elegidos, fotos, contacto, ventajas, para, setPara }: {
  elegidos: Unidad[]; fotos: Record<string, Foto[]>; contacto: ReturnType<typeof leerContacto>; ventajas: string[]; para: string; setPara: (s: string) => void
}) {
  const caja = useRef<HTMLDivElement>(null)
  const [escala, setEscala] = useState(1)
  const [galeria, setGaleria] = useState(true)
  const [trabajando, setTrabajando] = useState('')
  const [resultado, setResultado] = useState('')
  useEffect(() => anotarSiEsFalla('catalogo', 'pdf', resultado), [resultado])
  const entorno = puedeEntregar()
  const generando = useRef(false)
  // Si armarlo tardó y el navegador ya no deja abrir el menú de compartir, el PDF queda listo para un toque más
  const [porCompartir, setPorCompartir] = useState<{ blob: Blob; nombre: string } | null>(null)
  // ¿Para quién? El catálogo general no lleva nombre; si en el nombre escriben «catálogo completo», también es el general
  const [paraCliente, setParaCliente] = useState(() => !!para.trim())
  const destinatario = paraCliente && !esCatalogoGeneral(para) ? para.trim() : ''
  const recontar = useRef(() => {})
  const comun: Comun = useMemo(() => ({ contacto, fecha: fechaLarga(), ventajas }), [contacto, ventajas])
  const indices = paginasIndice(elegidos.length)
  // Hojas en orden: portada (+ índice), y por cada vehículo su ficha y, si tiene más fotos, su hoja de fotos
  const fuera = useFotosFuera()
  const hojasVehiculos = elegidos.flatMap((u, i) => {
    const f = paraMiPdf(u.placa, fotos[u.placa] ?? [], fuera) // solo las que este vendedor eligió para SU PDF
    return [{ tipo: 'ficha' as const, u, i, f }, ...(galeria && f.length > 1 ? [{ tipo: 'fotos' as const, u, i, f }] : [])]
  })
  const total = indices.length + hojasVehiculos.length
  const texto = textoWhatsApp(elegidos, contacto, contacto.negocio)
  // CAT-02: los que no tienen ninguna foto elegida salen sin foto en su hoja; se avisa antes de generar, con sus nombres
  const sinFoto = hojasVehiculos.filter((h) => h.tipo === 'ficha' && !h.f.length).map((h) => nombreCorto(h.u))

  useLayoutEffect(() => {
    const el = caja.current
    if (!el) return
    const medir = () => setEscala(Math.min(1, (el.clientWidth - 2) / HOJA.ancho))
    medir()
    const o = new ResizeObserver(medir)
    o.observe(el)
    return () => o.disconnect()
  }, [])

  async function pdf(compartir: boolean) {
    const hojas = [...(caja.current?.querySelectorAll<HTMLElement>('.hoja') ?? [])]
    if (!hojas.length) return
    setResultado('')
    setPorCompartir(null)
    generando.current = true
    const inicio = Date.now()
    try {
      const nombre = nombrePdf(contacto.negocio, destinatario)
      const { pdf: blob, sinCargar } = await generarPdf(hojas, nombre.replace(/\.pdf$/, ''), (h, t) => setTrabajando(h < t ? `Preparando hoja ${h + 1} de ${t}…` : 'Guardando…'))
      // Chrome solo abre el menú de compartir unos segundos después del toque: si tardó más, se pide un toque más
      if (compartir && entorno === 'web' && Date.now() - inicio > 4000 && navigator.canShare?.({ files: [new File([blob], nombre, { type: 'application/pdf' })] })) {
        setPorCompartir({ blob, nombre })
        setResultado(sinCargar ? `PDF listo, pero ${sinCargar} ${sinCargar === 1 ? 'foto no cargó' : 'fotos no cargaron'} (salen como recuadro gris).` : '')
        return
      }
      const r = await entregarArchivo(blob, nombre, compartir)
      if (r !== 'cancelado') anotarUso('catalogo', 'pdf-generado', { valor: elegidos.length, detalle: { hojas: total, galeria, entrega: r, mb: Math.round(blob.size / 104857.6) / 10 } })
      const fotos = sinCargar ? ` Ojo: ${sinCargar} ${sinCargar === 1 ? 'foto no cargó y salió' : 'fotos no cargaron y salieron'} como recuadro gris (¿sin señal o el servidor reiniciándose?): vuelve a generarlo en un momento.` : ''
      setResultado(({ app: 'PDF listo: elige con qué aplicación enviarlo.', compartido: 'PDF compartido.', descargado: `PDF descargado (${(blob.size / 1048576).toFixed(1)} MB).`, cancelado: '' }[r] + fotos).trim())
    } catch (e) {
      setResultado(`No se pudo crear el PDF: ${(e as Error).message}`)
    } finally { setTrabajando(''); generando.current = false; recontar.current() }
  }

  async function compartirListo() {
    if (!porCompartir) return
    let r: Awaited<ReturnType<typeof entregarArchivo>>
    try { r = await entregarArchivo(porCompartir.blob, porCompartir.nombre, true) }
    catch (e) { setResultado(`No se pudo compartir: ${(e as Error).message}. Usa «Descargar PDF».`); return }
    if (r !== 'cancelado') { anotarUso('catalogo', 'pdf-generado', { valor: elegidos.length, detalle: { hojas: total, galeria, entrega: r, mb: Math.round(porCompartir.blob.size / 104857.6) / 10 } }); setPorCompartir(null) }
    setResultado({ app: 'PDF listo: elige con qué aplicación enviarlo.', compartido: 'PDF compartido.', descargado: 'PDF descargado.', cancelado: '' }[r])
  }

  // La vista previa solo se vuelve a pintar si cambia lo que se ve en las hojas. Los avisos y el botón («Preparando…»,
  // «PDF descargado») no la tocan: en el celular, repintar decenas de hojas tardaba segundos en cada cambio de estado.
  const vista = useMemo(() => (
        <div className="vista-hojas" ref={caja}>
          {indices.map((idx, i) => (
            <MarcoHoja key={`i${i}`} escala={escala}>
              {i === 0 ? <Portada unidades={elegidos} indice={idx} para={destinatario} comun={comun} total={total} />
                : <HojaIndice unidades={elegidos} indice={idx} n={i + 1} total={total} comun={comun} />}
            </MarcoHoja>
          ))}
          {hojasVehiculos.map((h, k) => (
            <MarcoHoja key={`${h.tipo}-${h.u.placa}`} escala={escala}>
              {h.tipo === 'ficha'
                ? <HojaVehiculo u={h.u} foto={h.f[0]} numero={h.i + 1} n={indices.length + k + 1} total={total} comun={comun} masFotos={galeria ? h.f.length - 1 : 0} />
                : <HojaGaleria u={h.u} fotos={h.f.slice(1)} numero={h.i + 1} n={indices.length + k + 1} total={total} comun={comun} />}
            </MarcoHoja>
          ))}
        </div>
  ), [elegidos, indices.length, hojasVehiculos.map((h) => `${h.tipo}${h.u.placa}${h.f.map((f) => `${f.url}|${f.ancho ?? ''}x${f.alto ?? ''}|${JSON.stringify(f.encuadre ?? null)}|${f.estado ?? ''}`).join()}`).join(), escala, comun, destinatario, galeria, total]) // eslint-disable-line react-hooks/exhaustive-deps
  // Si cambia lo que se ve (otro vehículo, otra foto, otro encuadre, otro cliente), el PDF guardado para «un toque más» ya no
  // corresponde: se descarta para no enviar uno viejo
  useEffect(() => { setPorCompartir(null) }, [vista, destinatario])

  return (
    <section className="tarjeta exportar" aria-labelledby="t-exportar">
      <h2 id="t-exportar">Catálogo: {elegidos.length} {elegidos.length === 1 ? 'vehículo' : 'vehículos'} · {total} hojas</h2>
      {sinFoto.length > 0 && <p className="aviso sin-foto-pdf" role="status">{sinFoto.length === 1 ? '1 vehículo no tiene' : `${sinFoto.length} vehículos no tienen`} foto y {sinFoto.length === 1 ? 'sale' : 'salen'} sin ella en el PDF: {sinFoto.slice(0, 5).join(', ')}{sinFoto.length > 5 ? ` y ${sinFoto.length - 5} más` : ''}. Agrégalas arriba o quítalos de la selección.</p>}
      {elegidos.length > 40 && <p className="aviso" role="status">Son {total} hojas: en el teléfono el PDF puede tardar varios minutos y pesar demasiado para WhatsApp. Para un cliente conviene elegir menos (filtra por precio, marca o año).</p>}
      <div className="campos-negocio">
        <fieldset className="campo para-quien">
          <legend>¿Para quién es?</legend>
          <label className="opcion-cat"><input type="radio" name="para-quien" checked={!paraCliente} onChange={() => setParaCliente(false)} /> Catálogo general</label>
          <label className="opcion-cat"><input type="radio" name="para-quien" checked={paraCliente} onChange={() => setParaCliente(true)} /> Para un cliente</label>
        </fieldset>
        {paraCliente && <label className="campo"><span>Nombre del cliente</span><input className="entrada" value={para} onChange={(e) => setPara(e.target.value)} placeholder="Ej.: Juan Pérez" autoFocus /></label>}
        {paraCliente && para.trim() && esCatalogoGeneral(para) && <p className="ayuda">Eso no es un nombre: sale como catálogo general.</p>}
      </div>
      <label className="opcion-cat"><input type="checkbox" checked={galeria} onChange={(e) => setGaleria(e.target.checked)} /> Incluir la hoja de fotos de cada vehículo (si tiene más de una)</label>
      <div className="acciones-catalogo">
        {porCompartir
          ? <button type="button" className="boton principal grande" onClick={() => void compartirListo()}>PDF listo: tocar para compartir</button>
          : <button type="button" className="boton principal grande" disabled={!!trabajando || entorno === 'app-antigua'} onClick={() => void pdf(true)}>{trabajando || 'Compartir PDF'}</button>}
        <button type="button" className="boton secundario" disabled={!!trabajando || entorno !== 'web'} onClick={() => void pdf(false)}>Descargar PDF</button>
        <Copiar texto={texto} etiqueta="Copiar lista" />
        <a className="boton secundario" href={`https://wa.me/?text=${encodeURIComponent(texto)}`} target="_blank" rel="noreferrer" onClick={() => anotarUso('catalogo', 'lista-compartida', { valor: elegidos.length })}>Lista por WhatsApp</a>
      </div>
      {entorno === 'app-antigua' && <p className="aviso">Esta versión de la app instalada no puede guardar archivos. Actualiza la app, o abre esta página en Chrome para crear el PDF.</p>}
      <AvisoPreparado caja={caja} generando={generando} recontar={recontar} oculto={!!trabajando || !!porCompartir} titulo={nombrePdf(contacto.negocio, destinatario).replace(/\.pdf$/, '')} />
      {resultado && <p className="aviso" role="status">{resultado}</p>}
      <p className="ayuda">Vista previa: el PDF sale exactamente así.</p>
      {vista}
    </section>
  )
}

/**
 * La publicación general (feria de carros o de motos, fotos con precio y respuesta a un cliente) vive en AutoPublicador,
 * pestaña «General», junto a las demás publicaciones; aquí solo se enlaza (antes estaba repetida en el catálogo).
 */
function Feria({ lista }: { lista: Unidad[] }) {
  const n = lista.filter((u) => u.estado === 'disponible' && u.precio > 0).length
  if (!n) return null
  return (
    <section className="tarjeta feria" aria-labelledby="t-feria">
      <h2 id="t-feria">Publicación general para Facebook</h2>
      <p className="ayuda"><strong>{n} {n === 1 ? 'disponible' : 'disponibles'}.</strong> La feria de carros o de motos (títulos, la lista con precios y tu contacto) y las fotos con precio se arman solas con todo el catálogo, en AutoPublicador.</p>
      <a className="boton secundario" href="../?vista=general">Abrir la publicación general</a>
    </section>
  )
}

/**
 * Prepara el PDF por adelantado y muestra cuántas hojas están listas. Es un componente aparte a propósito: al cambiar el
 * aviso solo se vuelve a pintar este párrafo, no las decenas de hojas de la vista previa (eso era lo que más tardaba).
 */
function AvisoPreparado({ caja, generando, recontar, oculto, titulo }: {
  caja: RefObject<HTMLDivElement | null>; generando: RefObject<boolean>; recontar: RefObject<() => void>; oculto: boolean; titulo: string
}) {
  const [listas, setListas] = useState({ hechas: 0, total: 0 })
  const tituloActual = useRef(titulo)
  tituloActual.current = titulo
  // Las hojas se dibujan por adelantado mientras se ve la vista previa: cada cambio (cliente, precio, fotos…) vuelve a
  // dibujar solo las hojas que cambiaron, un momento después de dejar de escribir. Al compartir, el PDF ya está casi armado.
  useEffect(() => {
    const el = caja.current
    if (!el) return
    let vuelta = 0, espera = 0
    const contar = (hojas: HTMLElement[]) => setListas({ hechas: hojas.filter(hojaLista).length, total: hojas.length })
    const correr = (mia: number) => {
      const hojas = [...el.querySelectorAll<HTMLElement>('.hoja')]
      contar(hojas)
      const sigue = () => mia === vuelta && !generando.current
      // Con todas las hojas listas se arma también el PDF: al tocar «Compartir» sale de una
      void prepararHojas(hojas, sigue, () => contar(hojas)).then(() => (sigue() ? prepararPdf(hojas, tituloActual.current, sigue) : false)).catch(() => false)
    }
    // Al cambiar algo, el aviso se pone al día enseguida; el dibujo empieza un momento después de dejar de escribir
    let primera = true // al abrir se empieza casi enseguida; después de un cambio, un momento después de dejar de escribir
    const programar = () => { clearTimeout(espera); const mia = ++vuelta; contar([...el.querySelectorAll<HTMLElement>('.hoja')]); espera = window.setTimeout(() => correr(mia), primera ? 300 : 1200); primera = false }
    recontar.current = programar
    const o = new MutationObserver(programar)
    o.observe(el, { subtree: true, childList: true, attributes: true, characterData: true })
    programar()
    return () => { o.disconnect(); clearTimeout(espera); vuelta++ }
  }, [caja, generando, recontar])

  if (oculto || listas.total === 0) return null
  return (
    <p className="ayuda" role="status" aria-live="polite">{listas.hechas >= listas.total
      ? 'PDF preparado: se comparte al instante.'
      : `Preparando el PDF por adelantado: ${listas.hechas} de ${listas.total} hojas listas. Puedes compartir cuando quieras; solo faltará dibujar las que queden.`}</p>
  )
}

/** La hoja se dibuja a tamaño real (794 px) y se reduce con CSS para caber en el celular. */
function MarcoHoja({ escala, children }: { escala: number; children: ReactNode }) {
  return (
    <div className="marco-hoja" style={{ width: HOJA.ancho * escala, height: HOJA.alto * escala }}>
      <div style={{ transform: `scale(${escala})`, transformOrigin: 'top left', width: HOJA.ancho, height: HOJA.alto }}>{children}</div>
    </div>
  )
}
