import { Check, CircleCheck, CircleX, Cloud, Moon, Sun, SunMoon, TriangleAlert, X, type LucideIcon } from 'lucide-react'
import { Ico, Punto } from '../componentes/Ico'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Copiar } from '../componentes/Copiar'
import { almacen, copiar, guardarJson, leerJson } from '../servicios/almacen'
import { dinero, fechaLarga, km, precio as precioTexto } from '../dominio/formato' // precioTexto: «precio» es estado local
import { CampoPlaca } from '../componentes/CampoPlaca'
import { placasConocidas } from '../dominio/sugerencias'
import { usePlacasEquipo } from '../servicios/placasEquipo'
import { normalizarPlaca, placaValida, si } from '../servicios/placa'
import { pedirAmt, pedirConsulta, titulo } from './consulta'
import { usaServidorPropio } from '../servicios/servidorPropio'
import { anotarSiEsFalla } from '../servicios/uso'
import { guardaConsultas, ponerGuardaConsultas, registrarConsulta, sumarAmt } from '../servicios/registroPlacas'
import { precioDeTexto, recortar, recortarAmt, UNIDAD_VACIA, type Unidad } from '../catalogo/inventario'
import { crearRepositorio } from '../catalogo/repositorio'
import { contacto as contactoNegocio, LOGO } from '../catalogo/marca'
import { LogoMarca } from '../componentes/LogoMarca'
import {
  amtCerrada, avisosDe, centroRtv, compararFuentes, estadoRtv, plazoVencido, resumenRtv, tipoAmt, fecha, FUENTES_MANUALES, informeTexto, interpretacion, kilometraje, NOMBRE_FUENTE, nivelDeVerificacion,
  textoNivel, valoresPendientes, deudasSinConfirmar, type AmtConsulta, type Fuente, type MedicionAmt, type RespuestaConsulta, type SriConsulta,
} from './informe'

type EstadoAmt = 'cargando' | 'listo' | 'sin-respuesta'

const CLAVE_RECIENTES = 'ap.placas.recientes'
const CLAVE_TEMA = 'ap.placas.tema'
type Tema = 'sistema' | 'claro' | 'oscuro'
const TEMAS: Record<Tema, { icono: LucideIcon; nombre: string; siguiente: Tema }> = {
  sistema: { icono: SunMoon, nombre: 'Automático', siguiente: 'claro' },
  claro: { icono: Sun, nombre: 'Claro', siguiente: 'oscuro' },
  oscuro: { icono: Moon, nombre: 'Oscuro', siguiente: 'sistema' },
}


function aplicarTema(t: Tema) {
  const r = document.documentElement
  if (t === 'sistema') delete r.dataset.tema
  else r.dataset.tema = t
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#0c1a57') // marino de la cabecera en los dos temas
}

export function ConsultaPlacas() {
  const inicial = normalizarPlaca(new URLSearchParams(location.search).get('placa') ?? '')
  const [entrada, setEntrada] = useState(inicial)
  const [estado, setEstado] = useState<'inicio' | 'cargando' | 'listo' | 'error'>('inicio')
  const [datos, setDatos] = useState<RespuestaConsulta | null>(null)
  const [error, setError] = useState('')
  useEffect(() => anotarSiEsFalla('placas', 'consulta', error), [error])
  const [recientes, setRecientes] = useState<string[]>(() => leerJson<string[]>(CLAVE_RECIENTES, []).filter((x) => typeof x === 'string'))
  // Sugerencias al digitar: placas guardadas en este teléfono, de sus publicaciones y las que consultó el equipo
  const equipo = usePlacasEquipo()
  const conocidas = useMemo(() => placasConocidas(almacen.placas(), almacen.historial(), equipo), [equipo, recientes])
  const [tema, setTema] = useState<Tema>(() => { const t = leerJson<Tema>(CLAVE_TEMA, 'sistema'); return Object.hasOwn(TEMAS, t) ? t : 'sistema' })
  const [estadoAmt, setEstadoAmt] = useState<EstadoAmt>('cargando')
  // Cada placa consultada queda también en «Placas consultadas» de AutoPublicador (se puede apagar aquí o en Historial)
  const [guardarEnHistorial, setGuardarEnHistorial] = useState(guardaConsultas)
  const [guardado, setGuardado] = useState<'' | 'guardando' | 'guardada' | 'fallo'>('')
  const turno = useRef(0)

  useEffect(() => {
    aplicarTema(tema)
    guardarJson(CLAVE_TEMA, tema)
    if (tema !== 'sistema') return
    const m = matchMedia('(prefers-color-scheme: dark)')
    const cb = () => aplicarTema('sistema')
    m.addEventListener('change', cb)
    return () => m.removeEventListener('change', cb)
  }, [tema])

  const consultar = useCallback(async (valor: string, nuevo = false) => {
    const placa = normalizarPlaca(valor)
    setEntrada(placa)
    if (!placaValida(placa)) {
      setEstado('error')
      setError('Escribe una placa válida: 3 letras y 3 o 4 números (PBA1234), o de moto: 2 letras, 3 números y 1 letra (IA123B).')
      return
    }
    setEstado('cargando')
    setError('')
    history.replaceState(null, '', `?placa=${placa}`)
    // La AMT va en paralelo y llega después: el resultado del SRI y la ATM se muestra sin esperarla
    const mio = ++turno.current
    setEstadoAmt('cargando')
    // La AMT puede responder antes o después que el SRI: su respuesta se guarda aquí y se une a la que llegue después
    let amtLlego: { valor: AmtConsulta | undefined } | null = null
    let enHistorial = false // ya se guardó en «Placas consultadas»: la AMT que llegue después se le suma
    setGuardado('')
    void pedirAmt(placa, nuevo).then((a) => {
      if (turno.current !== mio) return
      amtLlego = { valor: a ?? undefined }
      setDatos((d) => (d && d.placa === placa ? { ...d, amt: a ?? undefined } : d))
      setEstadoAmt(a ? 'listo' : 'sin-respuesta')
      if (a?.encontrada) setRecientes((l) => { const n = [placa, ...l.filter((x) => x !== placa)].slice(0, 8); guardarJson(CLAVE_RECIENTES, n); return n })
      if (enHistorial) sumarAmt(placa, a)
    })
    try {
      const r = await pedirConsulta(placa, nuevo)
      if (turno.current !== mio) return
      const amtYa = amtLlego as { valor: AmtConsulta | undefined } | null
      setDatos({ ...r, amt: amtYa?.valor })
      setEstado('listo')
      if (r.sri.encontrada || r.atm.encontrada) setRecientes((l) => { const n = [placa, ...l.filter((x) => x !== placa)].slice(0, 8); guardarJson(CLAVE_RECIENTES, n); return n })
      if (r.sri.encontrada && guardaConsultas()) {
        setGuardado('guardando')
        void registrarConsulta(placa, amtYa?.valor).then((ok) => {
          enHistorial = ok
          // La AMT pudo llegar mientras se guardaba: se suma ahora
          const amtAhora = amtLlego as { valor: AmtConsulta | undefined } | null
          if (ok && amtAhora?.valor && amtAhora !== amtYa) sumarAmt(placa, amtAhora.valor)
          if (turno.current === mio) setGuardado(ok ? 'guardada' : 'fallo')
        })
      }
      document.title = `${placa} · Consulta de placas`
    } catch (e) {
      setEstado('error')
      setError((e as Error).message)
    }
  }, [])

  useEffect(() => { if (inicial) void consultar(inicial) }, [consultar, inicial])

  return (
    <main className="consulta-placas">
      <MarcaImpresion />
      <header className="cabecera-placas">
        <LogoMarca />
        <div>
          <h1>Consulta de placas</h1>
          <p className="ayuda">Datos oficiales del vehículo en Ecuador: SRI, ATM y AMT, verificados entre sí.</p>
        </div>
        <button type="button" className="boton secundario tema" onClick={() => setTema(TEMAS[tema].siguiente)} aria-label={`Tema: ${TEMAS[tema].nombre}. Cambiar`} title={`Tema: ${TEMAS[tema].nombre}`}>
          <Ico i={TEMAS[tema].icono} /> <span>{TEMAS[tema].nombre}</span>
        </button>
      </header>

      <form className="tarjeta buscador-placa" onSubmit={(e) => { e.preventDefault(); void consultar(entrada) }}>
        <CampoPlaca id="placa" clase="campo-placa" etiqueta="Placa del vehículo" placa={entrada} valida conocidas={conocidas} sinAyuda
          cambiar={setEntrada} elegir={(s) => { setEntrada(s.placa); void consultar(s.placa) }}
          despues={<button type="submit" className="boton principal grande" disabled={estado === 'cargando'}>{estado === 'cargando' ? 'Consultando…' : 'Consultar'}</button>} />
        <p id="ayuda-placa" className="ayuda">Autos: PBA1234 o PBA123 · Motos: IA123B. Sin guiones ni espacios (se quitan solos).</p>
        {recientes.length > 0 && (
          <div className="recientes" aria-label="Consultas recientes">
            <span>Recientes:</span>
            {recientes.map((p) => <button key={p} type="button" className="chip" onClick={() => void consultar(p)}>{p}</button>)}
          </div>
        )}
        <label className="casilla-historial">
          <input type="checkbox" checked={guardarEnHistorial} onChange={(e) => { ponerGuardaConsultas(e.target.checked); setGuardarEnHistorial(e.target.checked) }} />
          <span>Guardar cada placa consultada en el historial de AutoPublicador (para crear o corregir su publicación después)</span>
        </label>
        {guardado && (
          <p className={`estado-guardado ${guardado}`} role="status">
            {guardado === 'guardando' && 'Guardando en el historial…'}
            {guardado === 'guardada' && <><Ico i={Check} /> Guardada en «Placas consultadas» · <a href="../">abrir AutoPublicador → Historial</a></>}
            {guardado === 'fallo' && 'No se pudo guardar en el historial (la consulta sí se hizo). Vuelve a consultarla para intentarlo otra vez.'}
          </p>
        )}
      </form>

      {estado === 'cargando' && <Cargando placa={entrada} />}
      {estado === 'error' && <div className="tarjeta error-consulta" role="alert"><strong>No se pudo consultar</strong><p>{error}</p>{placaValida(entrada) && <button type="button" className="boton secundario" onClick={() => void consultar(entrada, true)}>Reintentar</button>}</div>}
      {estado === 'listo' && datos && <Resultado datos={datos} estadoAmt={estadoAmt} actualizar={() => void consultar(datos.placa, true)} />}
      {estado === 'inicio' && <Presentacion />}

      <footer className="pie-placas">
        <p>Solo se muestran datos del vehículo: ningún dato del propietario. Las consultas se guardan 6 horas para no sobrecargar las fuentes oficiales.</p>
        <p><a href="../">Ir a AutoPublicador</a> · <a href="../catalogo/">Catálogo para clientes</a></p>
      </footer>
    </main>
  )
}

function Presentacion() {
  return (
    <section className="tarjeta presentacion" aria-labelledby="t-que">
      <h2 id="t-que">¿Qué obtienes?</h2>
      <ul className="lista-check">
        <li><strong>Ficha del vehículo</strong> registrada en el SRI: marca, modelo, año, país, clase, servicio y cantón.</li>
        <li><strong>Verificación cruzada</strong>: el SRI y la ATM se comparan dato por dato.</li>
        <li><strong>Valores pendientes</strong> de matrícula y transferencia, con recargos e intereses.</li>
        <li><strong>Historial de pagos</strong> y cuántos traspasos de dominio se pagaron.</li>
        <li><strong>Cilindraje</strong> calculado con el impuesto ambiental pagado (cuando el SRI no lo informa).</li>
        <li><strong>Revisiones técnicas</strong> de Quito (AMT) y Guayaquil (ATM), con defectos encontrados.</li>
        <li><strong>Kilometraje</strong> registrado en cada revisión técnica, con alerta si el odómetro retrocedió.</li>
        <li>Accesos directos a <strong>CTE, ANT y AMT</strong> para consultar multas.</li>
      </ul>
    </section>
  )
}

function Cargando({ placa }: { placa: string }) {
  return (
    <section className="tarjeta cargando" aria-live="polite" aria-busy="true">
      <h2>Consultando {placa}…</h2>
      <ul className="pasos">
        <li><span className="girando" aria-hidden="true" /> SRI · matrícula, valores y pagos</li>
        <li><span className="girando" aria-hidden="true" /> ATM Guayaquil · datos y revisiones técnicas</li>
      </ul>
      <p className="ayuda">La primera consulta de una placa tarda unos segundos; las siguientes son inmediatas.</p>
    </section>
  )
}

function Resultado({ datos, estadoAmt, actualizar }: { datos: RespuestaConsulta; estadoAmt: EstadoAmt; actualizar: () => void }) {
  const comparacion = useMemo(() => compararFuentes(datos), [datos])
  const nivel = nivelDeVerificacion(datos, comparacion)
  const sello = textoNivel(datos, nivel)
  const inter = useMemo(() => interpretacion(datos), [datos])
  const avisos = useMemo(() => avisosDe(datos, inter), [datos, inter])
  const texto = useMemo(() => informeTexto(datos), [datos])
  const { sri, atm } = datos
  const b = sri.base
  const q = datos.amt?.encontrada ? datos.amt.vehiculo : undefined
  const nombre = [b?.descripcionMarca ?? atm.marca ?? q?.marca, b?.descripcionModelo ?? q?.modelo ?? atm.modelo, String(b?.anioAuto ?? atm.anio ?? q?.anio ?? '')].filter(Boolean).map(titulo).join(' ')
  const compartir = async () => {
    const url = `${location.origin}${location.pathname}?placa=${datos.placa}`
    if (navigator.share) { try { await navigator.share({ title: `Placa ${datos.placa}`, text: nombre, url }); return true } catch { /* cancelado */ } }
    return copiar(url)
  }

  return (
    <div className="resultado-placa">
      <section className={`tarjeta resumen-placa nivel-${nivel}`} aria-labelledby="t-resumen">
        <div className="titulo-placa">
          <span className="chapa grande">{datos.placa}</span>
          <div>
            <h2 id="t-resumen">{nombre || 'Sin datos del vehículo'}</h2>
            <p className="consultado">Consultado el {new Date(datos.consultado).toLocaleString('es-EC', { dateStyle: 'long', timeStyle: 'short' })}</p>
            <p className="consultado">{usaServidorPropio() ? <><Punto estado="ok" />Con el servidor del negocio (Ecuador): incluye la AMT de Quito</> : <><Ico i={Cloud} /> Con el servicio en la nube (sin la AMT de Quito)</>}</p>
          </div>
        </div>
        <div className={`sello nivel-${nivel}`} role="status">
          <strong><Ico i={nivel === 'verificada' ? CircleCheck : nivel === 'no-encontrada' ? CircleX : TriangleAlert} /> {sello.titulo}</strong>
          <span>{sello.texto}</span>
          {estadoAmt === 'cargando' && <span className="ayuda-sello"><span className="girando chico" aria-hidden="true" /> Consultando también la AMT de Quito…</span>}
        </div>
        <div className="fila acciones no-imprimir">
          <Copiar texto={texto} etiqueta="Copiar informe" principal />
          <a className="boton secundario" href={`https://wa.me/?text=${encodeURIComponent(texto)}`} target="_blank" rel="noreferrer">Enviar por WhatsApp</a>
          <Copiar accion={compartir} etiqueta="Compartir enlace" etiquetaOk="Enlace listo" />
          <button type="button" className="boton secundario" onClick={() => print()} title="Informe técnico completo con la marca del negocio">Imprimir informe</button>
          <button type="button" className="boton secundario" onClick={actualizar} title="Vuelve a consultar las fuentes sin usar la copia guardada">Actualizar datos</button>
        </div>
        {(sri.encontrada || atm.encontrada) && <AlCatalogo datos={datos} />}
      </section>

      {avisos.length > 0 && (
        <section className="tarjeta avisos-placa" aria-labelledby="t-avisos">
          <h2 id="t-avisos"><Ico i={TriangleAlert} /> Para tener en cuenta</h2>
          <ul>{avisos.map((a) => <li key={a}>{a}</li>)}</ul>
        </section>
      )}

      {comparacion.length > 0 && (
        <section className="tarjeta" aria-labelledby="t-verif">
          <h2 id="t-verif">Verificación entre fuentes</h2>
          <ul className="verificacion">
            {comparacion.map((c) => (
              <li key={c.dato}>
                <div className="verificacion-cabecera">
                  <strong>{c.dato}</strong>
                  <span className={`etiqueta-estado ${c.estado}`}>{{ coincide: <><Ico i={Check} /> Coincide</>, difiere: <><Ico i={TriangleAlert} /> Difiere</>, 'una-fuente': 'Una sola fuente' }[c.estado]}</span>
                </div>
                <dl>{(Object.entries(c.valores) as [Fuente, string][]).map(([f, v]) => <div key={f}><dt>{NOMBRE_FUENTE[f]}</dt><dd>{v}</dd></div>)}</dl>
              </li>
            ))}
          </ul>
          <p className="ayuda">La ATM guarda el modelo abreviado: se considera igual si coincide el comienzo.</p>
        </section>
      )}

      <FichaSri sri={sri} cilindraje={inter?.hallazgos.find((h) => h.campo === 'motor')} />
      {sri.encontrada && <Valores sri={sri} />}
      <Kilometraje amt={datos.amt} />
      {sri.encontrada && <Pagos sri={sri} />}
      <RevisionesAmt amt={datos.amt} estado={estadoAmt} />
      <Revisiones datos={datos} />
      <OtrasFuentes placa={datos.placa} conAmt={!!datos.amt?.encontrada} />
    </div>
  )
}

function Kilometraje({ amt }: { amt?: AmtConsulta }) {
  const k = useMemo(() => kilometraje(amt), [amt])
  if (!k.ultima) return null
  const lecturas = [...k.lecturas].reverse()
  return (
    <section className="tarjeta" aria-labelledby="t-km">
      <h2 id="t-km">Kilometraje registrado · AMT Quito</h2>
      <div className="cifras">
        <div><span>Última lectura</span><strong>{km(k.ultima.km)}</strong></div>
        <div><span>Fecha</span><strong>{fecha(k.ultima.fecha)}</strong></div>
        {k.porAnio && <div><span>Promedio por año</span><strong>{km(k.porAnio)}</strong></div>}
        <div><span>Lecturas</span><strong>{k.lecturas.length}</strong></div>
      </div>
      {k.retrocesos.length > 0 ? (
        <p className="alerta-km" role="alert"><Ico i={TriangleAlert} /> El odómetro retrocedió {k.retrocesos.length === 1 ? 'una vez' : `${k.retrocesos.length} veces`}: {k.retrocesos.map((x) => `${km(x.antes.km)} (${fecha(x.antes.fecha)}) → ${km(x.despues.km)} (${fecha(x.despues.fecha)})`).join('; ')}. Puede ser un cambio de tablero o una adulteración: pide la explicación y revisa el vehículo.</p>
      ) : k.lecturas.length > 1 && <p className="estado-ok"><Ico i={Check} /> El kilometraje siempre aumentó entre revisiones</p>}
      <div className="tabla-scroll">
        <table className="tabla">
          <thead><tr><th scope="col">Fecha</th><th scope="col" className="num">Kilometraje</th><th scope="col" className="num" title="Kilómetros recorridos desde la lectura anterior">Recorrido</th></tr></thead>
          <tbody>{lecturas.map((l, i) => {
            const previa = lecturas[i + 1]
            const dif = previa ? l.km - previa.km : null
            return <tr key={`${l.fecha}-${i}`}><td>{fecha(l.fecha)}</td><td className="num">{km(l.km)}</td><td className={`num ${dif !== null && dif < 0 ? 'negativo' : ''}`}>{dif === null ? '—' : `${dif > 0 ? '+' : ''}${km(dif)}`}</td></tr>
          })}</tbody>
        </table>
      </div>
      <p className="ayuda">Lecturas del odómetro tomadas en cada revisión técnica vehicular de Quito.</p>
    </section>
  )
}

const claseResultado = (r: string) => (/APROB|^OK$|EXONER/i.test(r) ? 'coincide' : /CONDIC|MODERAD|LEVE/i.test(r) ? 'una-fuente' : 'difiere')

function ListaMediciones({ lista }: { lista: MedicionAmt[] }) {
  return (
    <ul className="mediciones">
      {lista.map((m, i) => (
        <li key={i}>
          <span>{titulo(m.elemento)}{m.nota && <small> · «{m.nota}»</small>}</span>
          <span className="medicion-valor">{m.valor && <small>{m.valor}</small>}<span className={`etiqueta-estado ${claseResultado(m.resultado)}`}>{m.resultado}</span></span>
        </li>
      ))}
    </ul>
  )
}

function RevisionesAmt({ amt, estado }: { amt?: AmtConsulta; estado: EstadoAmt }) {
  if (estado === 'cargando') {
    return <section className="tarjeta cargando" aria-busy="true" aria-labelledby="t-amt"><h2 id="t-amt">Revisión técnica · AMT Quito</h2><p><span className="girando chico" aria-hidden="true" /> Consultando el historial de revisiones, el kilometraje y los defectos…</p></section>
  }
  if (!amt) {
    return (
      <section className="tarjeta" aria-labelledby="t-amt">
        <h2 id="t-amt">Revisión técnica · AMT Quito</h2>
        <p className="ayuda">{usaServidorPropio()
          ? (amtCerrada() ? `La AMT de Quito está cerrada ahora: atiende de lunes a viernes de 7:00 a 22:00. Vuelve a abrir ${amtCerrada()}; entonces pulsa «Actualizar datos».`
            : 'La AMT de Quito no respondió al servidor del negocio. Intenta «Actualizar datos» en un momento.')
          : <>La AMT de Quito solo atiende conexiones desde Ecuador. Conéctate al <a href="../catalogo/">servidor del negocio</a> con su clave (en el Catálogo) para ver aquí las revisiones, el kilometraje y los defectos; mientras tanto, ábrela con «Otras consultas oficiales».</>}</p>
      </section>
    )
  }
  if (!amt.encontrada) return <section className="tarjeta" aria-labelledby="t-amt"><h2 id="t-amt">Revisión técnica · AMT Quito</h2><p className="ayuda">La AMT de Quito no tiene revisiones de esta placa (el vehículo no se ha revisado en Quito).</p></section>
  const v = amt.vehiculo
  const revs = amt.revisiones ?? []
  const ultima = revs.find((r) => r.mediciones?.length)
  const rt = resumenRtv(amt)
  const t = tipoAmt(v?.tipo, v?.subtipo)
  return (
    <section className="tarjeta" aria-labelledby="t-amt">
      <h2 id="t-amt">Revisión técnica · AMT Quito</h2>
      {rt && (
        <div className="cifras">
          <div className={rt.vigenteHasta ? 'cifra-ok' : rt.pendiente ? 'cifra-alerta' : ''}>
            <span>Estado actual</span>
            <strong>{rt.vigenteHasta ? `Vigente hasta ${fecha(rt.vigenteHasta)}` : rt.pendiente ? 'Pendiente' : rt.porPresentar ? 'Por presentar' : 'Sin vigencia'}</strong>
            {rt.pendiente ? <small>No se presentó a la que vencía el {fecha(rt.pendiente.vence)}</small>
              : rt.porPresentar && <small>Plazo de este período: hasta el {fecha(rt.porPresentar.vence)}</small>}
          </div>
          {rt.ultima && <div><span>Última presentada</span><strong>{rt.ultima.estado} · {fecha(rt.ultima.fecha)}</strong><small>{rt.ultima.centro}</small></div>}
          <div><span>Revisiones</span><strong>{rt.presentadas} presentada{rt.presentadas === 1 ? '' : 's'}</strong>{rt.noPresentadas > 0 && <small>{rt.noPresentadas} sin presentar · desde {rt.desde}</small>}</div>
        </div>
      )}
      {v && (
        <dl className="ficha compacta">
          {([['Tipo', t.clase], ['Motor', t.motor ? `De ${t.motor}` : ''], ['Placa anterior', v.placaAnterior], ['Chasis (parcial)', v.chasis], ['Motor n.º (parcial)', v.motor]] as [string, string | null][])
            .filter(([, x]) => x).map(([k, x]) => <div key={k}><dt>{k}</dt><dd>{String(x).replace(/\*+/g, '•••')}</dd></div>)}
        </dl>
      )}
      {!revs.length ? <p className="ayuda">Sin revisiones registradas.</p> : (
        <div className="tabla-scroll">
          <table className="tabla">
            <thead><tr><th scope="col">Fecha</th><th scope="col">Resultado</th><th scope="col" className="num">Kilometraje</th></tr></thead>
            <tbody>{revs.map((r, i) => (
              <tr key={i}>
                <td>{r.fecha ? fecha(r.fecha) : <span className="ayuda">{plazoVencido(r.vence) ? 'Vencía' : 'Vence'} {fecha(r.vence)}</span>}{r.centro && <small className="desglose">{centroRtv(r.centro)}</small>}</td>
                <td>{!r.fecha && r.vence && !plazoVencido(r.vence) ? <span className="etiqueta-estado una-fuente">Por presentar</span>
                  : <span className={`etiqueta-estado ${claseResultado(r.estado)}`}>{estadoRtv(r.estado)}</span>}{r.defectos.length > 0 && <small className="desglose">{r.defectos.length} {r.defectos.length === 1 ? 'defecto' : 'defectos'}</small>}</td>
                <td className="num">{r.kilometraje ? km(r.kilometraje) : '—'}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {revs.filter((r) => r.defectos.length).map((r, i) => (
        <details key={i} className="detalle">
          <summary>Defectos del {fecha(r.fecha)} · {estadoRtv(r.estado)} ({r.defectos.length})</summary>
          <ListaMediciones lista={r.defectos} />
        </details>
      ))}
      {ultima && (
        <details className="detalle">
          <summary>Todas las pruebas de la última revisión ({fecha(ultima.fecha)}, {ultima.mediciones!.length})</summary>
          <p className="ayuda">Frenos, suspensión, alineación, luces, emisiones y ruido medidos por el centro de revisión.</p>
          <ListaMediciones lista={ultima.mediciones!} />
        </details>
      )}
    </section>
  )
}

function Fuente({ ok, error, nombre }: { ok: boolean; error?: string; nombre: string }) {
  return <span className={`fuente-estado ${ok ? 'ok' : 'falla'}`}>{ok ? <><Ico i={Check} /> {nombre}</> : <><Ico i={X} /> {nombre}: {error ?? 'sin datos'}</>}</span>
}

function FichaSri({ sri, cilindraje }: { sri: SriConsulta; cilindraje?: { etiqueta: string; valor: string } }) {
  if (!sri.encontrada || !sri.base) {
    return <section className="tarjeta" aria-labelledby="t-ficha"><h2 id="t-ficha">Ficha del SRI</h2><Fuente ok={false} error={sri.error} nombre="SRI" /></section>
  }
  const b = sri.base
  const filas: [string, unknown][] = [
    ['Marca', titulo(b.descripcionMarca)], ['Modelo registrado', b.descripcionModelo], ['Año del modelo', b.anioAuto], ['País de origen', titulo(b.descripcionPais)],
    ['Clase', titulo(b.nombreClase)], ['Servicio', titulo(b.descripcionServicio)],
    ['Color', [b.colorVehiculo1, b.colorVehiculo2].filter(Boolean).map(titulo).join(' / ')],
    [cilindraje?.etiqueta ?? 'Cilindraje', cilindraje?.valor ?? (b.cilindraje ? `${b.cilindraje} cc` : '')],
    ['Cantón de matrícula', titulo(b.descripcionCanton)], ['Placa registrada', sri.registrada], ['Código CAMV / CPN', b.numeroCamvCpn],
    ['Último año de matrícula pagado', b.ultimoAnioPagado], ['Última matrícula', fecha(b.fechaUltimaMatricula)], ['Matrícula vigente hasta', fecha(b.fechaCaducidadMatricula)],
    ['Fecha de compra / registro', fecha(b.fechaCompraRegistro)], ['Última revisión registrada', fecha(b.fechaRevision)],
    ['Exonerado', b.estadoExoneracion ? (si(b.estadoExoneracion) ? 'Sí' : 'No') : ''], ['Prohibido de enajenar', b.prohibidoEnajenar ? (si(b.prohibidoEnajenar) ? 'Sí (revisar antes de comprar)' : 'No') : ''],
    ['Vehículo eléctrico', si(b.verMensajeElectricos) ? 'Sí' : ''], ['Impuesto ambiental en cuotas', si(b.aplicaCuota) ? 'Sí' : ''],
    ['Motivo', b.mensajeMotivoAuto], ['Observación del SRI', b.observacion],
  ]
  const visibles = filas.filter(([, v]) => v !== undefined && v !== null && String(v).trim() !== '')
  const faltan = [['Color', b.colorVehiculo1], ['Cilindraje', b.cilindraje ?? cilindraje], ['Clase', b.nombreClase], ['Servicio', b.descripcionServicio], ['Cantón', b.descripcionCanton]]
    .filter(([, v]) => !v).map(([k]) => k)
  return (
    <section className="tarjeta" aria-labelledby="t-ficha">
      <h2 id="t-ficha">Ficha del vehículo · SRI</h2>
      <dl className="ficha">{visibles.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{String(v)}</dd></div>)}</dl>
      {faltan.length > 0 && <p className="ayuda">El SRI no informa para esta placa: {faltan.join(', ').toLowerCase()}. No se completan con suposiciones.</p>}
    </section>
  )
}

function Valores({ sri }: { sri: SriConsulta }) {
  const v = valoresPendientes(sri)
  const comps = (cod?: number) => (sri.componentes ?? []).find((c) => c.codigoRubro === cod)?.componentes ?? []
  return (
    <section className="tarjeta" aria-labelledby="t-valores">
      <h2 id="t-valores">Valores pendientes · SRI</h2>
      {deudasSinConfirmar(sri) ? <p className="aviso">No se pudieron consultar los valores pendientes en el SRI (falló esa parte). Vuelve a consultar en unos minutos.</p>
        : v.total === 0 ? <p className="estado-ok"><Ico i={Check} /> Sin valores pendientes en el SRI</p> : (
        <>
          <div className="cifras">
            <div><span>Total pendiente</span><strong>{dinero(v.total)}</strong></div>
            {v.matricula > 0 && <div><span>Matrícula e impuestos</span><strong>{dinero(v.matricula)}</strong></div>}
            {v.traspaso > 0 && <div><span>Transferencia de dominio</span><strong>{dinero(v.traspaso)}</strong></div>}
            {v.recargos > 0 && <div><span>Incluye recargos e intereses</span><strong>{dinero(v.recargos)}</strong></div>}
          </div>
          <div className="tabla-scroll">
            <table className="tabla">
              <thead><tr><th scope="col">Concepto</th><th scope="col">Tipo</th><th scope="col">Años</th><th scope="col" className="num">Valor</th></tr></thead>
              <tbody>
                {v.rubros.map((x, i) => (
                  <tr key={`${x.codigoRubro}-${i}`}>
                    <td>{titulo(x.descripcionRubro)}{comps(x.codigoRubro).length > 0 && <small className="desglose">{comps(x.codigoRubro).map((c) => `${titulo(c.codigoComponente)} ${c.anioFiscal ?? ''}: ${dinero(+(c.valorComponente ?? 0))}`).join(' · ')}</small>}</td>
                    <td>{titulo(x.descripcionTipoDeuda ?? x.codigoTipoDeuda)}</td>
                    <td>{x.anioDesdePago && x.anioDesdePago !== x.anioHastaPago ? `${x.anioDesdePago}–${x.anioHastaPago}` : x.anioHastaPago ?? '—'}</td>
                    <td className="num">{dinero(+(x.valorRubro ?? 0))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {(sri.planExcepcional ?? []).length > 0 && (
        <details className="detalle"><summary>Plan excepcional de pagos ({sri.planExcepcional!.length})</summary>
          <ul>{sri.planExcepcional!.map((p, i) => <li key={i}>{Object.entries(p).filter(([, x]) => x !== null && x !== '').map(([k, x]) => `${k}: ${x}`).join(' · ')}</li>)}</ul>
        </details>
      )}
    </section>
  )
}

function Pagos({ sri }: { sri: SriConsulta }) {
  const rp = sri.resumenPagos
  const pagos = sri.pagos ?? []
  const iacv = sri.impuestoAmbiental ?? []
  return (
    <section className="tarjeta" aria-labelledby="t-pagos">
      <h2 id="t-pagos">Historial de pagos · SRI</h2>
      {rp?.totalPagos ? (
        <div className="cifras">
          <div><span>Pagos registrados</span><strong>{rp.totalPagos}</strong></div>
          <div><span>Traspasos de dominio</span><strong>{rp.traspasos ?? 0}</strong></div>
          {rp.ultimoTraspaso && <div><span>Último traspaso</span><strong>{fecha(rp.ultimoTraspaso)}</strong></div>}
          {rp.primerPago && <div><span>Primer pago</span><strong>{fecha(rp.primerPago)}</strong></div>}
        </div>
      ) : <p className="ayuda">El SRI no registra pagos para esta placa.</p>}
      {pagos.length > 0 && (
        <div className="tabla-scroll">
          <table className="tabla">
            <caption>{pagos.length === 15 ? 'Los 15 pagos más recientes' : `${pagos.length} pagos`}</caption>
            <thead><tr><th scope="col">Fecha</th><th scope="col">Tipo</th><th scope="col" className="num">Monto</th></tr></thead>
            <tbody>{pagos.map((p, i) => <tr key={i}><td>{fecha(p.fechaDePago)}</td><td>{titulo(p.tipoDeuda).replace(/^Pago Del Valor De (La )?/i, '')}</td><td className="num">{p.monto != null ? dinero(+p.monto) : '—'}</td></tr>)}</tbody>
          </table>
        </div>
      )}
      {(sri.detallesPago ?? []).filter((d) => d.detalle?.length).map((d) => (
        <details key={d.fechaDePago} className="detalle">
          <summary>Detalle del pago del {fecha(d.fechaDePago)}</summary>
          <ul>{d.detalle.map((x, i) => <li key={i}>{titulo(x.descripcionRubro)} {x.anio} · {titulo(x.descripcionComponente)}: {dinero(+(x.valor ?? 0))}</li>)}</ul>
        </details>
      ))}
      {iacv.length > 0 && (
        <details className="detalle">
          <summary>Impuesto ambiental pagado por año ({iacv.length})</summary>
          <p className="ayuda">El SRI cobraba este impuesto según el cilindraje (2012–2019): con él se calcula el cilindraje registrado.</p>
          <ul>{[...iacv].sort((x, y) => +(y.anio ?? 0) - +(x.anio ?? 0)).map((x, i) => <li key={i}>{x.anio}: {dinero(+(x.valor ?? 0))}</li>)}</ul>
        </details>
      )}
    </section>
  )
}

function Revisiones({ datos }: { datos: RespuestaConsulta }) {
  const { atm } = datos
  const rev = atm.revisiones ?? []
  return (
    <section className="tarjeta" aria-labelledby="t-rtv">
      <h2 id="t-rtv">Revisión técnica · ATM Guayaquil</h2>
      {!atm.encontrada ? <Fuente ok={false} error={atm.error} nombre="ATM" /> : (
        <>
          <dl className="ficha compacta">
            <div><dt>Marca</dt><dd>{titulo(atm.marca)}</dd></div>
            <div><dt>Modelo</dt><dd>{atm.modelo}</dd></div>
            <div><dt>Año</dt><dd>{atm.anio}</dd></div>
          </dl>
          {rev.length === 0 ? <p className="ayuda">Sin revisiones técnicas en Guayaquil entre {atm.desde} y {atm.hasta}. Si el vehículo se matricula en Quito, revisa la AMT abajo.</p> : (
            <div className="tabla-scroll">
              <table className="tabla">
                <thead><tr><th scope="col">Fecha</th><th scope="col">Trámite</th><th scope="col">Resultado</th></tr></thead>
                <tbody>{rev.map((r, i) => (
                  <tr key={i}><td>{fecha(r.fecha)}</td><td>{titulo(r.observacion)}</td>
                    <td><span className={`etiqueta-estado ${claseResultado(r.estado)}`}>{titulo(r.estado)}</span>
                      {r.revision != null && <small className="desglose">Revisión n.º {r.revision}</small>}</td></tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  )
}

function OtrasFuentes({ placa, conAmt }: { placa: string; conAmt: boolean }) {
  return (
    <section className="tarjeta no-imprimir" aria-labelledby="t-otras">
      <h2 id="t-otras">Otras consultas oficiales</h2>
      <p className="ayuda">Estas consultas piden un captcha o no se dejan leer automáticamente: el botón copia la placa y abre la consulta oficial para que la pegues allí.</p>
      <ul className="otras-fuentes">
        {FUENTES_MANUALES.filter((f) => !(conAmt && f.amt)).map((f) => (
          <li key={f.url}>
            <div><strong>{f.nombre}</strong><small>{f.detalle}</small></div>
            <button type="button" className="boton secundario" onClick={async () => { await copiar(placa); window.open(f.url, '_blank', 'noopener') }}>Copiar placa y abrir</button>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Agrega el vehículo consultado al catálogo para clientes (con su precio) y lleva a su ficha en PDF. */
function AlCatalogo({ datos }: { datos: RespuestaConsulta }) {
  const [repo] = useState(crearRepositorio)
  const [ya, setYa] = useState<Unidad | null>(null)
  const [precio, setPrecio] = useState('')
  const [listo, setListo] = useState(false)
  const [error, setError] = useState('')
  const valor = precioDeTexto(precio)
  // ¿Ya está en el catálogo (en este teléfono o en el servidor propio)? Se muestra su precio
  useEffect(() => {
    let vivo = true
    void repo.cargar().then(({ unidades }) => {
      const u = unidades.find((x) => x.placa === datos.placa)
      if (vivo && u) { setYa(u); setPrecio(String(u.precio)); setListo(true) }
    }).catch(() => {})
    return () => { vivo = false }
  }, [repo, datos.placa])
  async function agregar() {
    const unidad: Unidad = { ...UNIDAD_VACIA, ...(ya ?? {}), placa: datos.placa, precio: valor, agregado: ya?.agregado ?? new Date().toISOString(),
      consulta: recortar(datos), amt: datos.amt?.encontrada ? recortarAmt(datos.amt) : ya?.amt, error: undefined }
    try { await repo.guardar(unidad); setYa(unidad); setListo(true); setError('') } catch (e) { setError((e as Error).message) }
  }
  return (
    <form className="al-catalogo no-imprimir" onSubmit={(e) => { e.preventDefault(); if (valor > 0) void agregar() }}>
      <label htmlFor="precio-catalogo">Precio de venta para el catálogo</label>
      <div className="fila">
        <input id="precio-catalogo" className="entrada" inputMode="decimal" placeholder="$ 3.990" value={precio} onChange={(e) => { setPrecio(e.target.value); setListo(false) }} />
        <button type="submit" className="boton principal" disabled={!(valor > 0)}>{ya && listo ? 'Actualizar precio' : 'Agregar al catálogo'}</button>
        {listo && <a className="boton secundario" href={`../catalogo/?placa=${datos.placa}`}>Ver ficha PDF ({precioTexto(valor)})</a>}
      </div>
      {error && <p className="aviso error">{error}</p>}
    </form>
  )
}

/** Cabecera y marca de agua del negocio: solo al imprimir o guardar el informe en PDF. */
function MarcaImpresion() {
  const [c] = useState(contactoNegocio)
  const [hoy] = useState(() => fechaLarga())
  return (
    <div className="marca-impresion" aria-hidden="true">
      <img className="marca-impresion-agua" src={LOGO} alt="" />
      <div className="marca-impresion-cabecera">
        <img src={LOGO} alt="" />
        <div><strong>Informe vehicular</strong><span>Datos oficiales del vehículo · {hoy}</span></div>
        {c.telefono && <p>{c.negocio}<b>{c.telefono}</b></p>}
      </div>
    </div>
  )
}
