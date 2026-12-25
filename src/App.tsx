import { anotarSiEsFalla, anotarUso } from './servicios/uso'
import { ArrowUp, Bell, FileText, Pencil, Search, WifiOff, X } from 'lucide-react'
import { Ico } from './componentes/Ico'
import { SELECCION_VACIA, type Seleccion } from './dominio/retoques'
import { useEffect, useMemo, useRef, useState } from 'react'
import { analizar } from './dominio/analizador'
import { publicacionVigente, comentarios as generarComentarios, descripciones as generarDescripciones, titulos as generarTitulos } from './dominio/plantillas'
import { VEHICULO_VACIO, vehiculoEsMoto, type Ajustes as TAjustes, type Origen, type Origenes, type Perfil, type Vehiculo } from './dominio/tipos'
import { almacen, guardarTexto, leerTexto, SIN_ESPACIO, type PlacaConsultada, type Publicacion } from './servicios/almacen'
import { investigarWikipedia, type Hallazgo, type Investigacion } from './servicios/investigador'
import { consultarSri, ErrorPlaca, interpretarPegado, interpretarSri, normalizarPlaca, placaValida } from './servicios/placa'
import { guardarConsultaPlaca } from './servicios/registroPlacas'
import { configServidor, identidadGuardada, servidorConsultas, usaServidorPropio } from './servicios/servidorPropio'
import { pedirAmt } from './placas/consulta'
import { investigacionAmt, unirInvestigaciones } from './placas/informe'
import { CampoPlaca } from './componentes/CampoPlaca'
import { placasConocidas, type PlacaConocida } from './dominio/sugerencias'
import { usePlacasEquipo } from './servicios/placasEquipo'
import { Ajustes } from './componentes/Ajustes'
import { FormPerfil } from './componentes/FormPerfil'
import { FormVehiculo } from './componentes/FormVehiculo'
import { Historial } from './componentes/Historial'
import { PanelInvestigacion, type EstadoInvestigacion } from './componentes/PanelInvestigacion'
import { fusionar, valorParaCampo, type Diferencia } from './dominio/fusion'
import { migrar } from './dominio/etiquetas'
import { Respuestas } from './componentes/Respuestas'
import { PublicacionGeneral } from './componentes/PublicacionGeneral'
import { useFotosConPrecio, useServidorDibuja } from './catalogo/fotosConPrecio'
import { useNegocioEnServidor } from './catalogo/marca'
import type { AvancePdf } from './catalogo/ParaOrbita'
import { useFotosFuera } from './catalogo/miSeleccion'
import { etiquetasMarketplace } from './dominio/marketplace'
import { Resultados } from './componentes/Resultados'
import { aplicarApariencia, seguirAlSistema } from './servicios/tema'
import { crearRepositorio, type Foto } from './catalogo/repositorio'
import { camposCambiados, cambiosParaUnidad, cambiosParaVehiculo, filtrarCambios, precioAnteriorTras } from './dominio/sincronia'
import { completarPublicacion, conOficial, precioPublicado, publicacionDeUnidad, unidadAlHistorial, unidadesCatalogo } from './servicios/sincronizar'
import type { Unidad } from './catalogo/inventario'
import { CAMPOS_PENDIENTE, completarUnidad, completarVehiculo, listaCampos, pendientes, urgentes, type CampoPendiente, type Pendiente } from './dominio/pendientes'
import { Pendientes } from './componentes/Pendientes'
import { LogoMarca } from './componentes/LogoMarca'

type Vista = 'crear' | 'general' | 'historial' | 'ajustes' | 'respuestas'
const VISTAS: Vista[] = ['crear', 'general', 'historial', 'ajustes', 'respuestas']
/** La pestaña abierta se recuerda al recargar (o al volver a la app); `?vista=general` la abre desde otro lado (el catálogo), y
 *  `?placa=` siempre es para crear su publicación. */
const vistaGuardada = (): Vista => {
  const direccion = new URLSearchParams(location.search), pedida = direccion.get('vista') as Vista
  if (direccion.get('placa')) return 'crear'
  const x = VISTAS.includes(pedida) ? pedida : (leerTexto('ap.vista') as Vista)
  return VISTAS.includes(x) ? x : 'crear'
}

interface AvisoFlotante { texto: string; deshacer?: () => void; ver?: () => void }

const IMPORTANTES: (keyof Vehiculo)[] = ['marca', 'modelo', 'anio', 'motor', 'transmision', 'precio']
const NOMBRE_CAMPO: Partial<Record<keyof Vehiculo, string>> = { marca: 'marca', modelo: 'modelo', version: 'versión', puertas: 'puertas', anio: 'año', motor: 'motor', transmision: 'transmisión', precio: 'precio', color: 'color', procedencia: 'procedencia', matricula: 'matrícula', carroceria: 'carrocería' }

const EJEMPLOS = [
  'Peugeot 206 XT 1.6 2008 procedencia argentina, techo corredizo, pantalla android, cámara de retro, aros. Matrícula 2025 cero multas. $4990 antes $5300, negociable, recibo carro o moto, a toda prueba',
  'Chevrolet Vitara clásico 3P DLX 1997 T/M A/A ecuatoriano, matrícula al día 2025, cero multas, 4990',
  'Toyota Hilux 2.5 2014 diésel 4x4 cabina doble 145.000 km, único dueño, $28500 negociable',
]

export default function App() {
  const [perfil, setPerfil] = useState<Perfil | null>(() => almacen.perfil())
  const [ajustes, setAjustes] = useState<TAjustes>(() => almacen.ajustes())
  const [vista, setVista] = useState<Vista>(vistaGuardada)
  const [aviso, setAviso] = useState<AvisoFlotante | null>(null)
  useEffect(() => anotarSiEsFalla('autopublicador', 'aviso', aviso?.texto), [aviso])
  useEffect(() => { const f = () => setAviso({ texto: 'Este teléfono no tiene espacio para guardar más: lo último no quedó guardado aquí. Libera espacio (fotos, apps) o exporta el historial en Ajustes' }); addEventListener(SIN_ESPACIO, f); return () => removeEventListener(SIN_ESPACIO, f) }, [])
  const [enLinea, setEnLinea] = useState(() => navigator.onLine)
  const [abajo, setAbajo] = useState(false)
  const borrador = useMemo(() => almacen.borrador(), [])
  const [texto, setTexto] = useState(borrador?.texto ?? '')
  const [v, setV] = useState<Vehiculo>(() => migrar(borrador?.vehiculo, VEHICULO_VACIO, (c) => borrador?.origenes?.[c] === 'manual')) // completa borradores antiguos
  const [origenes, setOrigenes] = useState<Origenes>(borrador?.origenes ?? {})
  const [generado, setGenerado] = useState(!!borrador?.vehiculo?.modelo)
  const [wiki, setWiki] = useState<EstadoInvestigacion>({ estado: 'inactivo' })
  const [placa, setPlaca] = useState(borrador?.placa ?? '')
  const [placaConsultada, setPlacaConsultada] = useState(borrador?.placa ?? '')
  const [seleccion, setSeleccion] = useState<Seleccion>(borrador?.seleccion ?? SELECCION_VACIA)
  const [sri, setSri] = useState<EstadoInvestigacion>({ estado: 'inactivo' })
  const [correcciones, setCorrecciones] = useState<string[]>([])
  const [diferencias, setDiferencias] = useState<Diferencia[]>([])
  const [historial, setHistorial] = useState<Publicacion[]>(() => almacen.historial())
  const [placas, setPlacas] = useState<PlacaConsultada[]>(() => almacen.placas())
  const [idPublicacion, setIdPublicacion] = useState<string>(() => borrador?.id ?? crypto.randomUUID())
  const textoGenerado = useRef(borrador?.texto ?? '')
  const claveInvestigada = useRef(borrador?.vehiculo?.modelo ? `${borrador.vehiculo.marca}|${borrador.vehiculo.modelo}|${borrador.vehiculo.anio}` : '')
  const ronda = useRef(0) // descarta respuestas de investigaciones anteriores
  const vActual = useRef(v)
  vActual.current = v
  const resultadosRef = useRef<HTMLElement>(null)
  const listaRef = useRef<HTMLElement>(null) // «Publicación lista»: ahí se abre un vehículo del catálogo, para copiar

  // Apariencia: tema y letra al instante; con «Automático» sigue al teléfono si cambia de modo
  useEffect(() => { aplicarApariencia(ajustes); return seguirAlSistema(() => aplicarApariencia(ajustes)) }, [ajustes.tema, ajustes.letra]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { guardarTexto('ap.vista', vista) }, [vista])
  useEffect(() => {
    const cambio = () => setEnLinea(navigator.onLine)
    const desplazar = () => setAbajo(window.scrollY > 900)
    window.addEventListener('online', cambio); window.addEventListener('offline', cambio); window.addEventListener('scroll', desplazar, { passive: true })
    return () => { window.removeEventListener('online', cambio); window.removeEventListener('offline', cambio); window.removeEventListener('scroll', desplazar) }
  }, [])
  // El aviso flotante se va solo (con tiempo suficiente para «Deshacer»)
  useEffect(() => { if (!aviso) return; const t = setTimeout(() => setAviso(null), 6000); return () => clearTimeout(t) }, [aviso])

  useEffect(() => { almacen.guardarBorrador({ texto, vehiculo: v, origenes, id: idPublicacion, placa: placaConsultada, seleccion }) }, [texto, v, origenes, idPublicacion, placaConsultada, seleccion])

  // Si la publicación ya está en el historial, cada cambio se guarda en ella al instante
  const guardada = historial.some((x) => x.id === idPublicacion)
  const huella = JSON.stringify([idPublicacion, v, seleccion])
  const huellaAnterior = useRef(huella)
  useEffect(() => {
    const anterior = huellaAnterior.current
    huellaAnterior.current = huella
    if (!guardada || huella === anterior || JSON.parse(anterior)[0] !== idPublicacion) return
    almacen.actualizarEnHistorial(publicacion())
    setHistorial(almacen.historial())
  }, [huella]) // eslint-disable-line react-hooks/exhaustive-deps

  // Otra pestaña de la app cambió algo: se refleja aquí
  useEffect(() => {
    const alCambiar = () => { setHistorial(almacen.historial()); setPlacas(almacen.placas()); setAjustes(almacen.ajustes()); setPerfil(almacen.perfil()) }
    window.addEventListener('storage', alCambiar)
    return () => window.removeEventListener('storage', alCambiar)
  }, [])

  // Catálogo para clientes (en este teléfono o en el servidor propio): misma placa = mismo vehículo, sincronizado al instante
  const [repoCatalogo] = useState(crearRepositorio)
  const placaActual = useRef(placaConsultada)
  placaActual.current = placaConsultada
  const editadoAqui = useRef(false) // solo lo que el vendedor cambia aquí viaja al catálogo (abrir una publicación no lo pisa)
  const [versionCatalogo, setVersionCatalogo] = useState(0) // sube con cada cambio del catálogo: recalcula los avisos
  // `?placa=` (botón «Títulos y descripciones» del catálogo): se abre con el catálogo ya cargado; si demora (sin señal), con la
  // copia de este teléfono
  const [placaPedida, setPlacaPedida] = useState(() => normalizarPlaca(new URLSearchParams(location.search).get('placa') ?? ''))
  // Mientras llega el pedido no se enseña lo que estaba abierto antes: son los títulos y el precio de OTRO vehículo, listos para
  // copiar (RC-42). Si al final no está en el catálogo, vuelve lo anterior
  const verResultados = generado && !placaPedida
  const [cargaCatalogo, setCargaCatalogo] = useState<'cargando' | 'demora' | 'lista'>('cargando')
  useEffect(() => { const t = setTimeout(() => setCargaCatalogo((x) => (x === 'cargando' ? 'demora' : x)), 4000); return () => clearTimeout(t) }, [])
  useEffect(() => {
    if (!placaPedida || !perfil || cargaCatalogo === 'cargando') return
    const u = unidadesCatalogo.get(placaPedida)
    if (!u && cargaCatalogo !== 'lista') return
    setPlacaPedida('')
    window.history.replaceState(null, '', location.pathname) // recargar no la vuelve a abrir
    if (u) abrirDelCatalogo(u); else setAviso({ texto: `${placaPedida} no está en el catálogo.` })
  }, [placaPedida, perfil, cargaCatalogo]) // eslint-disable-line react-hooks/exhaustive-deps
  const [fotosCatalogo, setFotosCatalogo] = useState<Record<string, Foto[]>>({}) // para la publicación general
  /** Una unidad del catálogo cambió: se refleja en el historial y en la publicación abierta (solo lo que cambió). */
  function recibirUnidad(u: Unidad) {
    const antes = unidadesCatalogo.get(u.placa), campos = camposCambiados(antes, u)
    const oficial = JSON.stringify([antes?.consulta, antes?.amt]) !== JSON.stringify([u.consulta, u.amt]) // el servidor volvió a consultar
    unidadesCatalogo.set(u.placa, u)
    setVersionCatalogo((x) => x + 1)
    if (!campos.size && !oficial) return
    if (unidadAlHistorial(u, campos)) setHistorial(almacen.historial())
    if (u.placa !== placaActual.current) return
    const al = conOficial(vActual.current, origenesActuales.current, u)
    const c = filtrarCambios(cambiosParaVehiculo(al.v, al.o, u), campos)
    if (!c && !al.cambio) return
    const nv = { ...al.v, ...c?.v }, no = { ...al.o, ...c?.o }
    vActual.current = nv; origenesActuales.current = no
    setV(nv); setOrigenes(no)
  }
  useEffect(() => {
    let vivo = true
    void repoCatalogo.cargar().then((d) => {
      if (!vivo) return
      // El historial de publicaciones se pone al día con el catálogo actual (lo cambiado mientras la app estaba cerrada):
      // así abrir una publicación vieja nunca devuelve al catálogo precios o datos viejos
      let historialCambio = false
      for (const u of d.unidades) { unidadesCatalogo.set(u.placa, u); if (unidadAlHistorial(u, camposCambiados(undefined, u))) historialCambio = true }
      if (historialCambio) setHistorial(almacen.historial())
      setFotosCatalogo(d.fotos)
      setVersionCatalogo((x) => x + 1)
    }).catch(() => { /* sin catálogo */ }).finally(() => { if (vivo) setCargaCatalogo('lista') })
    const fin = repoCatalogo.escuchar((e) => {
      if (e.tipo === 'borrada') { unidadesCatalogo.delete(e.placa); setFotosCatalogo((f) => { const n = { ...f }; delete n[e.placa]; return n }); setVersionCatalogo((x) => x + 1); return }
      if (e.tipo === 'unidad') recibirUnidad(e.unidad)
      else if (e.tipo === 'fotos') setFotosCatalogo((f) => ({ ...f, [e.placa]: e.fotos }))
      // Lo que el servidor no aceptó y los avisos (servidor desactualizado) también se ven aquí, no solo en el catálogo
      else if (e.tipo === 'cola' && e.rechazos.length) setAviso({ texto: `El catálogo no aceptó: ${e.rechazos.join(' · ')}` })
      else if (e.tipo === 'aviso') setAviso({ texto: e.texto })
    }, () => { /* el estado de la conexión se muestra en el catálogo */ })
    return () => { vivo = false; fin() }
  }, [repoCatalogo]) // eslint-disable-line react-hooks/exhaustive-deps

  // Avisos: vehículos con datos por completar (catálogo + historial); se completan desde el panel de la campana
  const [verPendientes, setVerPendientes] = useState(false)
  const unidadesLista = useMemo(() => [...unidadesCatalogo.values()], [versionCatalogo]) // eslint-disable-line react-hooks/exhaustive-deps
  // Fotos con precio: en «General» todas; en segundo plano (unos segundos después de abrir, en ratos libres) solo las que le
  // faltan al servidor del negocio, para Órbita (src/catalogo/fotosConPrecio.ts)
  const fuera = useFotosFuera()
  const [fondo, setFondo] = useState(false)
  useEffect(() => { const t = setTimeout(() => setFondo(true), 5000); return () => clearTimeout(t) }, [])
  const conServidor = useMemo(() => !!configServidor()?.clave, [])
  // El catálogo en PDF, las fichas y las fotos con precio para Órbita los rehace solo el servidor del negocio; si él no puede
  // (no tiene con qué, falla o el administrador lo apagó), los arma esta app mientras está abierta, como siempre
  const dibuja = useServidorDibuja(fondo && conServidor)
  const armaEstaApp = fondo && (!conServidor || (dibuja !== undefined && !dibuja?.solo))
  const conPrecio = useFotosConPrecio(unidadesLista, fotosCatalogo, fuera, perfil, ajustes, vista === 'general' ? 'vista' : armaEstaApp ? 'fondo' : 'nada')
  // Datos del negocio para Órbita (nombre, asesor, teléfono, ubicación): los mismos de las fotos con precio y el PDF
  useNegocioEnServidor(perfil, ajustes, fondo)
  // Lo que cuenta el marco oculto que arma los PDF para Órbita (src/catalogo/ParaOrbita.tsx). Solo le importa al administrador
  const [avancePdf, setAvancePdf] = useState<AvancePdf | null>(null)
  useEffect(() => {
    const oir = (e: MessageEvent) => { if (e.origin === location.origin && e.data?.tipo === 'ap-pdf-orbita') setAvancePdf(e.data as AvancePdf) }
    window.addEventListener('message', oir)
    return () => window.removeEventListener('message', oir)
  }, [])
  const faltaPdf = useMemo(() => {
    if (identidadGuardada(configServidor())?.rol === 'vendedor') return ''
    const delServidor = dibuja?.estado === 'fallido' ? `${dibuja.texto}. ` : ''
    if (!armaEstaApp || !avancePdf?.faltan) return delServidor.trim()
    const { faltan, total, general, fallo } = avancePdf
    return `${delServidor}${general ? 'Falta el catálogo para Órbita.' : 'Faltan fichas en PDF para Órbita.'} ${fallo ? `${fallo.replace(/\.+$/, '')}. Se intenta de nuevo en un minuto: ${total - faltan} de ${total} listos.` : `Se está armando: ${total - faltan} de ${total}. Deja la app abierta.`}`
  }, [avancePdf, dibuja, armaEstaApp])
  const listaPendientes = useMemo(() => pendientes(historial, [...unidadesCatalogo.values()]), [historial, versionCatalogo]) // eslint-disable-line react-hooks/exhaustive-deps
  const nUrgentes = urgentes(listaPendientes).length
  const urgentesAntes = useRef<number | null>(null)
  const avisosListos = useRef(false) // al abrir la app no se avisa de lo que ya estaba (el catálogo carga un instante después)
  useEffect(() => { const t = setTimeout(() => { avisosListos.current = true }, 2500); return () => clearTimeout(t) }, [])
  useEffect(() => {
    // Llegaron vehículos nuevos con datos importantes por completar (p. ej., varias placas a la vez): se avisa
    if (avisosListos.current && urgentesAntes.current !== null && nUrgentes > urgentesAntes.current && !verPendientes) {
      const nuevos = urgentes(listaPendientes)
      setAviso({ texto: `${nUrgentes === 1 ? `${nuevos[0].nombre}: falta ${listaCampos(nuevos[0].faltan.filter((c) => CAMPOS_PENDIENTE[c].importante))}` : `${nUrgentes} vehículos con datos importantes por completar`}`, ver: () => setVerPendientes(true) })
    }
    urgentesAntes.current = nUrgentes
  }, [nUrgentes]) // eslint-disable-line react-hooks/exhaustive-deps

  /** Completa un dato desde el panel de avisos: en el catálogo (si la placa está ahí) o en la publicación; luego en todo el sistema. */
  function completarPendiente(p: Pendiente, campo: CampoPendiente, valor: string) {
    const u = p.enCatalogo ? unidadesCatalogo.get(p.placa) : undefined
    if (u) {
      const c = completarUnidad(u, campo, valor)
      if (!c) return
      const nueva = { ...u, ...c, actualizado: new Date().toISOString() }
      void repoCatalogo.guardar(nueva).catch(() => setAviso({ texto: `No se pudo guardar en el catálogo: revisa la conexión con el servidor.` }))
      recibirUnidad(nueva)
    } else {
      const r = completarVehiculo(campo, valor)
      if (!r || !p.publicacion) return
      if (p.publicacion === idPublicacion) cambiar(r[0], r[1] as never)
      else if (completarPublicacion(p.publicacion, r[0], r[1])) setHistorial(almacen.historial())
    }
    setAviso({ texto: `${CAMPOS_PENDIENTE[campo].nombre} de ${p.nombre} guardado en todo el sistema` })
  }
  useEffect(() => {
    if (!placaConsultada || !editadoAqui.current) return
    const t = setTimeout(() => {
      editadoAqui.current = false
      const u = unidadesCatalogo.get(placaConsultada)
      const c = u && cambiosParaUnidad(u, v, origenes)
      if (!u || !c) return
      const nueva = { ...u, ...c, actualizado: new Date().toISOString() }
      unidadesCatalogo.set(nueva.placa, nueva)
      void repoCatalogo.guardar(nueva).catch(() => { /* se reintenta con el siguiente cambio */ })
    }, 500)
    return () => clearTimeout(t)
  }, [v, origenes, placaConsultada, repoCatalogo])

  /** Con placa: lo que ya se sabe de ella (catálogo o publicaciones anteriores) completa la publicación nueva y detecta si bajó de precio. */
  function completarConConocido(p: string, id: string) {
    const u = unidadesCatalogo.get(p)
    let nv = vActual.current, no = origenesActuales.current
    const c = u && cambiosParaVehiculo(nv, no, u, true)
    if (c) { nv = { ...nv, ...c.v }; no = { ...no, ...c.o } }
    const publicado = precioPublicado(p, id)
    if (!c?.v.precioAnterior && !nv.precioAnterior && +nv.precio > 0 && publicado > +nv.precio) { nv = { ...nv, precioAnterior: String(publicado) }; no = { ...no, precioAnterior: 'auto' } }
    if (nv === vActual.current) return
    vActual.current = nv; origenesActuales.current = no
    setV(nv); setOrigenes(no)
    editadoAqui.current = true
  }

  // Texto libre en vivo: con la publicación ya generada, lo que se escribe actualiza los datos que vinieron del texto
  useEffect(() => {
    if (!generado || texto === textoGenerado.current) return
    const t = setTimeout(() => {
      textoGenerado.current = texto
      const a = analizar(texto), nv = { ...vActual.current }, no = { ...origenesActuales.current }
      for (const k of Object.keys(VEHICULO_VACIO) as (keyof Vehiculo)[]) {
        if (no[k] && no[k] !== 'texto' && !((no[k] === 'wikipedia' || no[k] === 'google') && a.origenes[k])) continue // SRI y lo editado a mano mandan
        ;(nv as unknown as Record<string, unknown>)[k] = a.vehiculo[k]
        if (a.origenes[k]) no[k] = 'texto'; else delete no[k]
      }
      vActual.current = nv; origenesActuales.current = no
      setV(nv); setOrigenes(no); setCorrecciones(a.correcciones); editadoAqui.current = true
    }, 350)
    return () => clearTimeout(t)
  }, [texto, generado])

  // Si cambia el modelo, lo investigado del modelo anterior ya no vale: se quita y se investiga el nuevo
  const claveModelo = `${v.marca}|${v.modelo}|${v.anio}`
  useEffect(() => {
    if (!generado || sri.estado === 'buscando' || wiki.estado === 'buscando' || !claveInvestigada.current || claveModelo === claveInvestigada.current) return
    const t = setTimeout(() => {
      const nv = { ...vActual.current }, no = { ...origenesActuales.current }
      for (const k of Object.keys(no) as (keyof Vehiculo)[]) if (no[k] === 'wikipedia' || no[k] === 'google') { (nv as unknown as Record<string, unknown>)[k] = VEHICULO_VACIO[k]; delete no[k] }
      vActual.current = nv; origenesActuales.current = no
      setV(nv); setOrigenes(no)
      claveInvestigada.current = claveModelo
      const n = ++ronda.current
      buscarWikipedia(nv, n)
    }, 1200)
    return () => clearTimeout(t)
  }, [claveModelo, generado, sri.estado, wiki.estado]) // eslint-disable-line react-hooks/exhaustive-deps

  /** La publicación en pantalla, con el texto vigente. */
  function publicacion(): Publicacion {
    const textos = ctx ? publicacionVigente(ctx, seleccion) : { titulo: '', descripcion: '' }
    return { id: idPublicacion, fecha: new Date().toISOString(), texto, vehiculo: v, origenes, ...textos, seleccion, placa: placaConsultada || undefined }
  }

  const faltantes = IMPORTANTES.filter((k) => !v[k] && !(k === 'transmision' && vehiculoEsMoto(v, placaConsultada))) // a una moto no se le pregunta la caja
  const ctx = useMemo(() => (perfil ? { v, perfil, beneficios: ajustes.beneficios, ubicacion: ajustes.ubicacion, respuestas: ajustes.respuestas } : null), [v, perfil, ajustes])
  const titulos = useMemo(() => (ctx ? generarTitulos(ctx) : []), [ctx])
  const descripciones = useMemo(() => (ctx ? generarDescripciones(ctx) : []), [ctx])
  const etiquetasFB = useMemo(() => etiquetasMarketplace(v, ajustes.ubicacion), [v, ajustes.ubicacion])
  const comentarios = useMemo(() => (ctx ? generarComentarios(ctx) : []), [ctx])
  const equipo = usePlacasEquipo()
  const conocidas = useMemo(() => placasConocidas(placas, historial, equipo), [placas, historial, equipo])
  const placaNormal = normalizarPlaca(placa)
  const placaOk = !placa.trim() || placaValida(placaNormal)

  /** Completa los campos vacíos con lo investigado (sobre el estado actual: el vendedor pudo editar mientras tanto). */
  const origenesActuales = useRef(origenes)
  origenesActuales.current = origenes

  /** Fusiona lo investigado: el SRI manda sobre el texto (y se informan las diferencias); el resto solo completa vacíos. */
  function completarCon(r: Investigacion, origen: Origen) {
    const f = fusionar(vActual.current, origenesActuales.current, r, origen)
    vActual.current = f.vehiculo
    origenesActuales.current = f.origenes
    setV(f.vehiculo)
    setOrigenes(f.origenes)
    if (f.diferencias.length) setDiferencias((d) => [...d.filter((x) => !f.diferencias.some((y) => y.campo === x.campo)), ...f.diferencias])
  }

  /** Deshace la prioridad del SRI: vuelve a los valores del texto. */
  function usarTexto() {
    const nv = { ...vActual.current }
    for (const d of diferencias) (nv as unknown as Record<string, unknown>)[d.campo] = d.anterior
    vActual.current = nv
    setV(nv)
    setOrigenes((co) => { const n = { ...co }; for (const d of diferencias) n[d.campo] = 'texto'; return n })
    setDiferencias([])
  }

  async function buscarWikipedia(base: Vehiculo, n: number) {
    claveInvestigada.current = `${base.marca}|${base.modelo}|${base.anio}`
    if (!base.modelo) { setWiki({ estado: 'inactivo' }); return }
    setWiki({ estado: 'buscando' })
    try {
      const r = await investigarWikipedia(base)
      if (n === ronda.current) { setWiki({ estado: 'listo', resultado: r }); completarCon(r, 'wikipedia') }
    } catch (e) {
      if (n === ronda.current) setWiki({ estado: 'error', error: 'No se pudo consultar Wikipedia. Revisa tu conexión a internet.' })
      console.error(e)
    }
  }

  /** Consulta la placa en el SRI; si el navegador no puede, deja el panel para pegar el resultado. */
  async function buscarPlaca(p: string, n: number) {
    setSri({ estado: 'buscando' })
    // Con el servidor propio (en Ecuador) también llega la revisión técnica de la AMT, en paralelo
    const amtPedida = usaServidorPropio() ? pedirAmt(p, false).catch(() => null) : Promise.resolve(null)
    try {
      const { base, rubros, pagos, registrada, componentes, detallesPago, resumenPagos, impuestoAmbiental, incompleto } = await consultarSri(p, fetch, 15000, servidorConsultas())
      const r = interpretarSri(p, base, rubros, pagos, registrada || p, { componentes, detallesPago, resumenPagos, impuestoAmbiental, incompleto })
      registrarPlaca(p, r) // se recuerda aunque el vendedor ya esté con otro vehículo
      if (n !== ronda.current) return
      setSri({ estado: 'listo', resultado: r })
      completarCon(r, 'sri')
      // La AMT llega aparte: no demora al SRI ni a Wikipedia, y completa el kilometraje solo si está vacío
      void amtPedida.then((amt) => {
        const a = investigacionAmt(amt)
        if (!a) return
        const todo = unirInvestigaciones(r, a)
        registrarPlaca(p, todo)
        if (n !== ronda.current) return
        setSri({ estado: 'listo', resultado: todo })
        completarCon(a, 'amt')
      })
    } catch (e) {
      almacen.guardarPlacaSinRespuesta(p, (e as Error).message)
      setPlacas(almacen.placas())
      if (n === ronda.current) setSri({ estado: 'error', error: (e as Error).message, sinAcceso: e instanceof ErrorPlaca && e.tipo === 'sin-acceso' })
    }
  }

  async function generar() {
    const a = analizar(texto)
    // Mismo vehículo (misma placa y mismo texto): se vuelve a consultar sin perder lo que el vendedor marcó o editó a mano
    const mismo = generado && placaNormal === placaConsultada && texto === textoGenerado.current
    if (mismo) {
      for (const [k, o] of Object.entries(origenes) as [keyof Vehiculo, Origen][]) if (o === 'manual') {
        ;(a.vehiculo as unknown as Record<string, unknown>)[k] = v[k]
        a.origenes[k] = 'manual'
      }
    }
    textoGenerado.current = texto
    anotarUso('autopublicador', 'publicacion-generada', { placa: placaNormal || undefined, detalle: { conPlaca: !!placa.trim(), repetida: !!mismo } })
    const n = ++ronda.current
    vActual.current = a.vehiculo
    setV(a.vehiculo); setOrigenes(a.origenes); setGenerado(true); if (!mismo) { setIdPublicacion(crypto.randomUUID()); setSeleccion(SELECCION_VACIA) } setCorrecciones(a.correcciones); setDiferencias([]); origenesActuales.current = a.origenes
    setSri({ estado: 'inactivo' }); setWiki({ estado: 'inactivo' })
    setPlacaConsultada(placa.trim() ? placaNormal : '')
    if (placa.trim()) completarConConocido(placaNormal, mismo ? idPublicacion : '')
    editadoAqui.current = true
    setTimeout(() => resultadosRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 50)
    // Con placa: el SRI primero (puede ser la única fuente de marca y modelo). Si el texto ya trae el modelo, todo en paralelo.
    // Con placa, el SRI va primero: Wikipedia investiga el vehículo que realmente registra esa placa
    if (placa.trim()) await buscarPlaca(placaNormal, n)
    if (n !== ronda.current) return
    const base = vActual.current
    await buscarWikipedia(base, n)
  }

  /** Guarda la placa en el historial de placas consultadas (la más reciente primero). */
  function registrarPlaca(p: string, r: Investigacion) {
    guardarConsultaPlaca(p, r)
    setPlacas(almacen.placas())
  }

  /** Sugerencia elegida en el campo de placa: carga lo guardado al instante; si no tuvo respuesta, solo completa la placa. */
  function elegirSugerencia(s: PlacaConocida) {
    if (s.consultada) usarPlaca(s.consultada, texto)
    else if (s.publicacion && s.vehiculo && !texto.trim()) abrir(s.publicacion)
    else setPlaca(s.placa)
  }

  /** Nueva publicación con una placa del historial: usa los datos guardados, sin volver a consultar el SRI. */
  function usarPlaca(p: PlacaConsultada, descripcion = '') {
    if (p.sinRespuesta) { nuevo(); setPlaca(p.placa); setVista('crear'); return }
    const n = ++ronda.current
    const a = descripcion.trim() ? analizar(descripcion) : { vehiculo: VEHICULO_VACIO, origenes: {} as Origenes, correcciones: [] }
    vActual.current = a.vehiculo
    textoGenerado.current = descripcion
    setTexto(descripcion); setPlaca(p.placa); setPlacaConsultada(p.placa); setCorrecciones(a.correcciones); setDiferencias([]); setOrigenes(a.origenes); origenesActuales.current = a.origenes; setV(a.vehiculo)
    setWiki({ estado: 'inactivo' })
    setSri({ estado: 'listo', resultado: p.resultado })
    completarConConocido(p.placa, '')
    completarCon(p.resultado, 'sri')
    setGenerado(true); setIdPublicacion(crypto.randomUUID()); setSeleccion(SELECCION_VACIA); setVista('crear')
    buscarWikipedia(vActual.current, n)
  }

  function pegarSri(t: string): boolean {
    const r = interpretarPegado(placaConsultada, t)
    if (!r) return false
    setSri({ estado: 'listo', resultado: r })
    completarCon(r, 'sri')
    registrarPlaca(placaConsultada, r)
    if (wiki.estado === 'inactivo' && vActual.current.modelo) buscarWikipedia(vActual.current, ronda.current)
    return true
  }

  function cambiar<K extends keyof Vehiculo>(campo: K, valor: Vehiculo[K]) {
    editadoAqui.current = true
    setV((cv) => ({ ...cv, [campo]: valor }))
    setOrigenes((co) => ({ ...co, [campo]: 'manual' }))
  }

  /**
   * Precio editado a mano: si baja respecto al que tenía al empezar a escribir (el publicado), ese queda como
   * «precio anterior» y todas las plantillas anuncian la rebaja; si vuelve a subir, la rebaja desaparece sola.
   * Un precio anterior escrito a mano se respeta.
   */
  function cambiarPrecio(valor: string, base: number) {
    editadoAqui.current = true
    const manual = origenesActuales.current.precioAnterior === 'manual'
    const ant = manual ? +vActual.current.precioAnterior || 0 : precioAnteriorTras(+valor, base, +vActual.current.precioAnterior || 0)
    setV((cv) => ({ ...cv, precio: valor, precioAnterior: manual ? cv.precioAnterior : ant ? String(ant) : '' }))
    setOrigenes((co) => ({ ...co, precio: 'manual', ...(manual ? {} : { precioAnterior: 'auto' as const }) }))
  }

  function aplicar(h: Hallazgo, opcion: string) {
    const campo = h.campo
    if (!campo) return
    const origen: Origen = /wikipedia\.org/.test(h.fuente.url) ? 'wikipedia' : /sri\.gob\.ec/.test(h.fuente.url) ? 'sri' : /amt\.gob\.ec/.test(h.fuente.url) ? 'amt' : 'manual'
    const valor = valorParaCampo(campo, opcion)
    if (campo === 'equipamiento') setV((cv) => ({ ...cv, equipamiento: cv.equipamiento.includes(valor) ? cv.equipamiento : [...cv.equipamiento, valor] }))
    else setV((cv) => ({ ...cv, [campo]: valor }))
    setOrigenes((co) => ({ ...co, [campo]: origen }))
  }

  function nuevo() {
    ronda.current++
    claveInvestigada.current = ''; textoGenerado.current = ''; setSeleccion(SELECCION_VACIA)
    setTexto(''); setPlaca(''); setPlacaConsultada(''); setV(VEHICULO_VACIO); setOrigenes({}); setGenerado(false); setCorrecciones([]); setDiferencias([])
    setWiki({ estado: 'inactivo' }); setSri({ estado: 'inactivo' })
    setIdPublicacion(crypto.randomUUID())
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  /** Empezar otro vehículo: si la publicación en pantalla no está guardada, se puede deshacer. */
  function nuevoConAviso() {
    const deshacer = volverAlActual()
    nuevo()
    if (deshacer) setAviso({ texto: 'Se empezó un vehículo nuevo.', deshacer })
  }

  /** Para «Deshacer»: vuelve a la publicación en pantalla si no estaba guardada (null = no se perdería nada). */
  function volverAlActual(): (() => void) | null {
    if (guardada || !generado) return null
    const antes = { texto, v, origenes, placa, placaConsultada, seleccion, id: idPublicacion }
    return () => {
      ronda.current++
      textoGenerado.current = antes.texto
      claveInvestigada.current = `${antes.v.marca}|${antes.v.modelo}|${antes.v.anio}`
      setTexto(antes.texto); setV(antes.v); setOrigenes(antes.origenes); setPlaca(antes.placa); setPlacaConsultada(antes.placaConsultada)
      setSeleccion(antes.seleccion); setIdPublicacion(antes.id); setGenerado(true)
    }
  }

  /** Un vehículo del catálogo, directo a sus títulos y descripciones para copiar. Solo se mira: no cambia el catálogo ni guarda. */
  function abrirDelCatalogo(u: Unidad) {
    const p = publicacionDeUnidad(u, historial, perfil, ajustes)
    const deshacer = p.id === idPublicacion ? null : volverAlActual()
    abrir(p)
    if (deshacer) setAviso({ texto: `Se abrió ${u.placa}. Lo que tenías sin guardar se puede recuperar.`, deshacer })
    setTimeout(() => listaRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 100)
  }

  /** Nueva publicación con los mismos datos de otra (p. ej., otro carro igual o para publicarla otra vez). */
  function duplicar(p: Publicacion) {
    abrir({ ...p, id: crypto.randomUUID(), estado: undefined })
    setAviso({ texto: 'Copia lista para editar. Guárdala cuando esté lista.' })
    window.scrollTo({ top: 0 })
  }

  function borrarPublicacion(id: string) {
    const antes = almacen.historial()
    almacen.borrarDeHistorial(id); setHistorial(almacen.historial())
    setAviso({ texto: 'Publicación eliminada.', deshacer: () => { almacen.reponerHistorial(antes); setHistorial(almacen.historial()) } })
  }

  function borrarPlacaConAviso(pl: string) {
    const antes = almacen.placas()
    almacen.borrarPlaca(pl); setPlacas(almacen.placas())
    setAviso({ texto: `Placa ${pl} eliminada.`, deshacer: () => { almacen.reponerPlacas(antes); setPlacas(almacen.placas()) } })
  }

  function abrir(p: Publicacion) {
    ronda.current++
    textoGenerado.current = p.texto
    claveInvestigada.current = `${p.vehiculo.marca}|${p.vehiculo.modelo}|${p.vehiculo.anio}`
    setSeleccion(p.seleccion ?? SELECCION_VACIA)
    // Con placa del catálogo, lo compartido (precio, estado, datos) se toma del catálogo al abrir: la copia guardada puede ser vieja
    let v0 = migrar(p.vehiculo, VEHICULO_VACIO, (c) => p.origenes?.[c] === 'manual'), o0 = p.origenes
    const enCatalogo = p.placa ? unidadesCatalogo.get(normalizarPlaca(p.placa)) : undefined
    if (enCatalogo) { const al = conOficial(v0, o0 ?? {}, enCatalogo); v0 = al.v; o0 = al.o }
    const delCatalogo = enCatalogo && cambiosParaVehiculo(v0, o0, enCatalogo)
    if (delCatalogo) { v0 = { ...v0, ...delCatalogo.v }; o0 = { ...o0, ...delCatalogo.o } }
    setTexto(p.texto); setV(v0); setOrigenes(o0); setGenerado(true); setIdPublicacion(p.id)
    setWiki({ estado: 'inactivo' }); setSri({ estado: 'inactivo' })
    setPlaca(p.placa ?? ''); setPlacaConsultada(p.placa ?? ''); setCorrecciones([]); setDiferencias([]); setVista('crear')
  }

  if (!perfil) {
    return (
      <main className="bienvenida">
        <div className="tarjeta">
          <h1>AutoPublicador</h1>
          <p className="lema">Escribe los datos de un carro y obtén títulos y descripciones listos para Facebook Marketplace.</p>
          <p className="ayuda">Primero, tus datos de vendedor. Se guardan solo en este dispositivo y puedes cambiarlos después en Ajustes.</p>
          <FormPerfil textoBoton="Empezar" alGuardar={(p) => { almacen.guardarPerfil(p); setPerfil(p) }} />
        </div>
      </main>
    )
  }

  return (
    <>
      {/* Catálogo y fichas en PDF para Órbita: la página del catálogo, oculta, los arma con sus mismas hojas y los sube al
          servidor del negocio (src/catalogo/ParaOrbita.tsx). Solo si el servidor no se encarga él mismo. */}
      {armaEstaApp && conServidor && <iframe src="catalogo/?orbita=1" title="Catálogo en PDF para Órbita" aria-hidden="true" tabIndex={-1}
        style={{ position: 'fixed', left: -10000, top: 0, width: 794, height: 1123, border: 0, pointerEvents: 'none' }} />}
      <header className="barra">
        <div className="marca-app">
          <LogoMarca />
          <div>
            <h1 className="nombre-app"><strong>AutoPublicador</strong></h1>
            <small>{perfil.nombre}</small>
          </div>
        </div>
        <nav>
          {VISTAS.map((x) => (
            <button key={x} type="button" className={vista === x ? 'activa' : ''} onClick={() => { setVista(x); if (x === 'respuestas') window.scrollTo(0, 0) }}>
              {x === 'crear' ? 'Crear' : x === 'general' ? 'General' : x === 'historial' ? `Historial${historial.length + placas.length ? ` (${historial.length + placas.length})` : ''}` : x === 'ajustes' ? 'Ajustes' : 'Respuestas'}
            </button>
          ))}
        </nav>
      </header>
      <nav className="accesos" aria-label="Otras herramientas">
        <button type="button" className={`campana${nUrgentes ? ' con' : ''}`} aria-expanded={verPendientes} onClick={() => setVerPendientes((x) => !x)}
          aria-label={nUrgentes ? `${nUrgentes} vehículos con datos importantes por completar` : 'Avisos: todo al día'}>
          <Ico i={Bell} /> {nUrgentes ? <>Por completar <b>{nUrgentes}</b></> : 'Al día'}
        </button>
        <a href="catalogo/"><Ico i={FileText} /> Catálogo PDF para clientes</a>
        <a href="placas/"><Ico i={Search} /> Consulta de placas</a>
      </nav>
      {verPendientes && (
        <div className="panel-pendientes">
          <div className="tarjeta">
            <button type="button" className="icono cerrar-panel" aria-label="Cerrar avisos" onClick={() => setVerPendientes(false)} style={{ position: 'absolute', top: 4, right: 4 }}><Ico i={X} /></button>
            <Pendientes lista={listaPendientes} completar={completarPendiente}
              textoAbrir={(p) => (p.publicacion ? 'Abrir publicación' : 'Ver en el catálogo')}
              abrir={(p) => {
                const pub = p.publicacion && historial.find((x) => x.id === p.publicacion)
                if (pub) { abrir(pub); setVerPendientes(false); window.scrollTo({ top: 0 }) } else location.href = `catalogo/?placa=${p.placa}`
              }} />
          </div>
        </div>
      )}
      {!enLinea && <div className="sin-conexion" role="status"><Ico i={WifiOff} /> Sin conexión: puedes editar y copiar; la placa y la investigación necesitan internet</div>}
      {enLinea && faltaPdf && <div className="sin-conexion falta-pdf" role="status"><Ico i={FileText} /> {faltaPdf}</div>}

      <main className="contenido">
        {vista === 'ajustes' && (
          <Ajustes perfil={perfil} ajustes={ajustes}
            guardarPerfil={(p) => { almacen.guardarPerfil(p); setPerfil(p) }}
            guardarAjustes={(a) => { almacen.guardarAjustes(a); setAjustes(a) }}
            borrarTodo={() => { almacen.borrarTodo(); location.reload() }}
            restaurado={() => { setHistorial(almacen.historial()); setPlacas(almacen.placas()); setAjustes(almacen.ajustes()); setPerfil(almacen.perfil()) }} />
        )}

        {vista === 'general' && (
          <PublicacionGeneral unidades={unidadesLista} perfil={perfil} ajustes={ajustes} conPrecio={conPrecio} />
        )}

        {vista === 'respuestas' && (
          <Respuestas lista={verResultados ? comentarios : []} vehiculo={[v.marca, v.modelo, v.anio].filter(Boolean).join(' ')} irACrear={() => setVista('crear')} />
        )}

        {vista === 'historial' && (
          <Historial lista={historial} placas={placas} unidades={unidadesLista} abrirUnidad={abrirDelCatalogo} abrir={abrir} usarPlaca={usarPlaca} duplicar={duplicar}
            cambiarEstado={(id, e) => { almacen.cambiarEstado(id, e); setHistorial(almacen.historial()) }}
            perfil={perfil} ajustes={ajustes} refrescar={() => { setHistorial(almacen.historial()); setPlacas(almacen.placas()) }}
            borrar={borrarPublicacion} borrarPlaca={borrarPlacaConAviso} />
        )}

        {vista === 'crear' && (
          <>
            {placaPedida && <section className="tarjeta paso" role="status"><p className="ayuda">Abriendo los títulos y descripciones de {placaPedida}…</p></section>}
            <section className="tarjeta paso">
              <h2><span className="numero">1</span> Describe el vehículo</h2>
              <p className="ayuda">Lo importante para identificarlo: marca, modelo, año, motor, transmisión, precio y lo que lo hace atractivo.</p>
              <textarea className="entrada" rows={4} value={texto} onChange={(e) => setTexto(e.target.value)}
                placeholder="Ej.: Kia Rio 1.4 2016 manual, 85.000 km, aire, pantalla, matrícula 2025, $11.500 negociable" />
              <CampoPlaca placa={placa} valida={placaOk} conocidas={conocidas} cambiar={setPlaca} elegir={elegirSugerencia} />
              <div className="fila">
                <button type="button" className="boton principal grande" disabled={(!texto.trim() && !placa.trim()) || !placaOk} onClick={generar}>Generar publicación</button>
                {generado && <button type="button" className="boton secundario" onClick={nuevoConAviso}>Nuevo vehículo</button>}
              </div>
              {!texto && (
                <div className="ejemplos">
                  <small>Probar con un ejemplo:</small>
                  {EJEMPLOS.map((e) => <button key={e} type="button" className="chip" onClick={() => setTexto(e)}>{e.slice(0, 38)}…</button>)}
                </div>
              )}
            </section>

            {verResultados && (
              <>
                <section className="tarjeta paso" ref={resultadosRef}>
                  <h2><span className="numero">2</span> Datos del vehículo</h2>
                  {diferencias.length > 0 && (
                    <div className="aviso">
                      La placa {placaConsultada} está registrada en el SRI con datos distintos a tu texto; se usaron los del SRI:
                      <ul>{diferencias.map((d) => <li key={d.campo}>{NOMBRE_CAMPO[d.campo] ?? d.campo}: «{d.anterior}» → {d.oficial ? `«${d.oficial}»` : 'se quitó (era del modelo de tu texto, no de esta placa)'}</li>)}</ul>
                      <button type="button" className="enlace" onClick={usarTexto}>Usar los datos de mi texto</button>
                    </div>
                  )}
                  {correcciones.map((c) => <p key={c} className="aviso"><Ico i={Pencil} /> {c}. Si no era eso, corrígelo abajo.</p>)}
                  {faltantes.length > 0 && (
                    <p className="aviso">Faltan datos importantes: {faltantes.map((f) => NOMBRE_CAMPO[f]).join(', ')}. Complétalos para una publicación más completa.</p>
                  )}
                  <FormVehiculo v={v} origenes={origenes} faltantes={faltantes} cambiar={cambiar} cambiarPrecio={cambiarPrecio}
                    etiquetas={ajustes.etiquetas} guardarEtiquetas={(e) => { const a = { ...ajustes, etiquetas: e }; almacen.guardarAjustes(a); setAjustes(a) }} />
                </section>

                <section className="tarjeta paso">
                  <h2><span className="numero">3</span> Datos reales del modelo</h2>
                  <PanelInvestigacion v={v} placa={placaConsultada} sri={sri} wikipedia={wiki} pegarSri={pegarSri} aplicar={aplicar} />
                </section>

                <section className="tarjeta paso" ref={listaRef}>
                  <h2><span className="numero">4</span> Publicación lista</h2>
                  <Resultados v={v} placa={placaNormal || undefined} titulos={titulos} descripciones={descripciones}
                    seleccion={seleccion} cambiar={setSeleccion} guardada={guardada} etiquetas={etiquetasFB}
                    alGuardar={() => { almacen.guardarEnHistorial(publicacion()); setHistorial(almacen.historial()) }} />
                </section>
              </>
            )}
          </>
        )}
      </main>
      {abajo && !aviso && <button type="button" className="ir-arriba" aria-label="Ir arriba" title="Ir arriba" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}><Ico i={ArrowUp} /></button>}
      {aviso && (
        <div className="aviso-flotante" role="status">
          <span>{aviso.texto}</span>
          {aviso.deshacer && <button type="button" onClick={() => { aviso.deshacer!(); setAviso(null) }}>Deshacer</button>}
          {aviso.ver && <button type="button" onClick={() => { aviso.ver!(); setAviso(null); window.scrollTo({ top: 0, behavior: 'smooth' }) }}>Ver</button>}
        </div>
      )}
      <footer className="pie">Datos guardados solo en este dispositivo · AutoPublicador v{__VERSION__}</footer>
    </>
  )
}
