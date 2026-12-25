// «Datos y auditoría»: indicadores del negocio (inventario, ingresos y ventas por día, días hasta la venta, rebajas, marcas,
// calidad de las fichas, uso del equipo) y descarga de todo para auditar en Excel. Los cálculos los hace el servidor del negocio
// (servidor-local/datos.py) con la bitácora permanente; aquí solo se muestran y se descargan.
import { useEffect, useState } from 'react'
import { cabecerasServidor, pedirJson, type ConfigServidor } from '../servicios/servidorPropio'
import { precio } from '../dominio/formato'
import { NOMBRES_CAMPO } from './inventario'
import { entregarArchivo } from './pdf'

interface Dia { fecha: string; ingresados: number; vendidos: number; disponibles: number }
interface Marca { marca: string; ingresados: number; vendidos: number; en_catalogo: number; precio_promedio: number | null; dias_venta_promedio: number | null }
interface Semaforo { regla: string; nombre: string; unidad: string; valor: number | null; nivel: 'verde' | 'amarillo' | 'rojo' | null; accion: string | null; placas: string[]; antes: { semana: string; valor: number | null } | null }
interface PorAtender { placa: string; vehiculo: string; precio: number | null; dias: number | null; dias_mismo_precio: number | null; etapa: 30 | 60 | 90 | null; sugerido: number | null; texto_hace: number | null }
export interface Indicadores {
  // Desde el contrato 15 (un servidor anterior no los trae)
  tablero?: Semaforo[]; por_atender?: PorAtender[]; rebaja_habitual_pct?: number | null
  cargas?: { quien: string; vehiculos: number; completitud: number | null; incompletos: string[] }[]
  periodo: { desde: string; hasta: string; dias: number }
  inventario: { disponibles: number; reservados: number; valor_disponible: number; precio_mediano: number | null; antiguedad_mediana: number | null; estancados_60: number; estancados_90: number }
  flujo: { ingresados: number; vendidos: number; conversion: number | null; ingresos_por_dia: number; ventas_por_semana: number; dias_venta_mediana: number | null
    dias_venta_promedio: number | null; monto_vendido: number; rebajas: number; rebaja_promedio_pct: number | null; vendidos_sin_fecha: number; reservas_caidas: number }
  diario: Dia[]
  marcas: Marca[]
  calidad: { sin_fotos: number; pocas_fotos: number; sin_consulta_oficial: number; completitud_promedio: number | null; sin_fotos_placas: string[] }
  consultas: { total: number; placas: number; al_catalogo: number; conversion: number | null }
  fuentes: { fuente: string; consultas: number; exito: number; ms_promedio: number | null }[]
  uso: { pdf_generado: number; publicacion_generada: number; texto_copiado: number; exportaciones: number }
  actividad: { acciones: number; dispositivos: { dispositivo: string; acciones: number }[] }
  bitacora: { eventos: number; reconstruidos: number; desde: string | null }
}

const PERIODOS = [{ dias: 7, nombre: '7 días' }, { dias: 30, nombre: '30 días' }, { dias: 90, nombre: '90 días' }, { dias: 0, nombre: 'Todo' }] as const
const CONJUNTOS = [
  ['vehiculos', 'Vehículos (uno por fila, con su historia)'], ['ventas', 'Ventas'], ['precios', 'Cambios de precio'], ['diario', 'Resumen por día'],
  ['marcas', 'Por marca'], ['consultas', 'Placas consultadas'], ['eventos', 'Bitácora completa (cada hecho)'], ['resumen', 'Indicadores'],
] as const

/** AAAA-MM-DD de hace «dias» días, en la fecha de Ecuador (UTC-5, sin horario de verano). */
export function fechaHace(dias: number, ahora = new Date()): string {
  return new Date(ahora.getTime() - 5 * 3600e3 - dias * 86400e3).toISOString().slice(0, 10)
}

const pct = (x: number | null | undefined) => (x == null ? '—' : `${Math.round(x * 100)} %`)
const num = (x: number | null | undefined, unidad = '') => (x == null ? '—' : `${x.toLocaleString('es-EC', { maximumFractionDigits: 1 })}${unidad}`)

/** Junta los días en semanas cuando son muchos (el gráfico se lee mejor con 13 barras que con 90). */
export function agrupar(dias: Dia[]): { etiqueta: string; ingresados: number; vendidos: number }[] {
  const corta = (f: string) => `${f.slice(8, 10)}/${f.slice(5, 7)}`
  if (dias.length <= 31) return dias.map((d) => ({ etiqueta: corta(d.fecha), ingresados: d.ingresados, vendidos: d.vendidos }))
  const grupos: { etiqueta: string; ingresados: number; vendidos: number }[] = []
  for (let i = 0; i < dias.length; i += 7) {
    const s = dias.slice(i, i + 7)
    grupos.push({ etiqueta: `sem. ${corta(s[0].fecha)}`, ingresados: s.reduce((a, d) => a + d.ingresados, 0), vendidos: s.reduce((a, d) => a + d.vendidos, 0) })
  }
  return grupos
}

function Grafico({ dias }: { dias: Dia[] }) {
  const barras = agrupar(dias)
  const max = Math.max(1, ...barras.flatMap((b) => [b.ingresados, b.vendidos]))
  const ancho = 100 / barras.length
  const semanal = dias.length > 31
  return (
    <figure className="grafico-datos">
      <figcaption>
        Ingresados y vendidos por {semanal ? 'semana' : 'día'}
        <span className="leyenda"><span className="serie ingresados" aria-hidden="true" /> Ingresados <span className="serie vendidos" aria-hidden="true" /> Vendidos</span>
      </figcaption>
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label={`Gráfico: ${barras.reduce((a, b) => a + b.ingresados, 0)} ingresados y ${barras.reduce((a, b) => a + b.vendidos, 0)} vendidos en el período`}>
        <line x1="0" y1="39.6" x2="100" y2="39.6" className="eje" />
        {barras.map((b, i) => {
          const w = ancho * 0.36
          const x = i * ancho + ancho * 0.12
          const alto = (n: number) => (n / max) * 37
          return (
            <g key={b.etiqueta + i}>
              <title>{`${b.etiqueta}: ${b.ingresados} ingresados, ${b.vendidos} vendidos`}</title>
              {b.ingresados > 0 && <rect className="ingresados" x={x} y={39.6 - alto(b.ingresados)} width={w} height={alto(b.ingresados)} rx="0.6" />}
              {b.vendidos > 0 && <rect className="vendidos" x={x + w + ancho * 0.04} y={39.6 - alto(b.vendidos)} width={w} height={alto(b.vendidos)} rx="0.6" />}
            </g>
          )
        })}
      </svg>
      <div className="eje-x" aria-hidden="true"><span>{barras[0]?.etiqueta}</span><span>{barras[barras.length - 1]?.etiqueta}</span></div>
    </figure>
  )
}

function Cifra({ valor, nombre, detalle }: { valor: string; nombre: string; detalle?: string }) {
  return <div className="cifra"><strong>{valor}</strong><span>{nombre}</span>{detalle && <small>{detalle}</small>}</div>
}

const NIVEL = { verde: 'Bien', amarillo: 'Atento', rojo: 'Actúa' } as const
const diaCorto = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`

/** Los seis semáforos del patio: el color siempre va con su palabra (no todos distinguen verde de rojo). */
function Tablero({ filas }: { filas: Semaforo[] }) {
  return (
    <ul className="tablero">
      {filas.map((f) => (
        <li key={f.regla} className={f.nivel ?? 'sin-dato'}>
          <span className="nivel">{f.nivel ? NIVEL[f.nivel] : 'Sin dato'}</span>
          <span><strong>{f.valor == null ? '—' : `${num(f.valor)} ${f.unidad}`}</strong> · {f.nombre}
            {f.antes?.valor != null && <small> · antes {num(f.antes.valor)} (semana del {diaCorto(f.antes.semana)})</small>}
            {f.accion && <em>{f.accion}</em>}
            {f.placas.length > 0 && <small className="placas">{f.placas.join(', ')}</small>}</span>
        </li>
      ))}
    </ul>
  )
}

function ListaPorAtender({ filas, habitual }: { filas: PorAtender[]; habitual?: number | null }) {
  if (!filas.length) return <p className="ayuda">Nada pendiente: ningún disponible lleva 30 días con el mismo precio ni tiene un anuncio viejo.</p>
  return (
    <>
      <ul className="lista-datos por-atender">
        {filas.map((f) => (
          <li key={f.placa}><strong>{f.vehiculo}</strong> ({f.placa}){f.precio ? ` · ${precio(f.precio)}` : ''}
            {f.etapa && <><br />{f.dias} días en venta y {f.dias_mismo_precio} con el mismo precio.{f.sugerido ? <> Rebaja para pensar: <strong>{precio(f.sugerido)}</strong>.</> : null}</>}
            {f.texto_hace != null && <><br />Su anuncio se preparó hace {f.texto_hace} días: toca renovarlo.</>}</li>
        ))}
      </ul>
      <p className="ayuda">{habitual ? `La rebaja sale de lo que tú sueles bajar cada vez (${num(habitual)} %) y nunca pasa de tu precio mínimo.` : 'Todavía hay pocas rebajas en tu historia para sugerir un precio.'} Nada cambia solo.</p>
    </>
  )
}

interface Historia {
  dias_en_catalogo: number | null; dias_mismo_precio: number | null; total: number; precios: { momento: string; precio: number }[]
  hechos: { momento: string; tipo: string; que: string; campo: string | null; antes: string | null; despues: string | null; quien: string | null; reconstruido: boolean }[]
}

/** «Historia de este vehículo» (solo el administrador): la curva de su precio y todo lo que le pasó, de la bitácora. */
export function HistoriaVehiculo({ c, placa, version }: { c: ConfigServidor; placa: string; version?: number }) {
  const [abierto, setAbierto] = useState(false)
  const [h, setH] = useState<Historia | null>(null)
  const [error, setError] = useState('')
  const { url, clave } = c
  useEffect(() => {
    if (!abierto) return
    let vivo = true
    setError('')
    pedirJson<Historia>({ url, clave }, `/catalogo/datos/historia/${placa}`).then((x) => { if (vivo) setH(x) }, (e: Error) => { if (vivo) setError(`No se pudo leer su historia: ${e.message}`) })
    return () => { vivo = false }
  }, [abierto, url, clave, placa, version])
  const cuando = (iso: string) => `${diaCorto(iso)} ${iso.slice(11, 16)}`
  const dato = (x: string | null) => (x == null ? '—' : x.length > 60 ? `${x.slice(0, 60)}…` : x)
  return (
    <details className="historia-vehiculo" onToggle={(e) => setAbierto((e.target as HTMLDetailsElement).open)}>
      <summary>Historia de este vehículo</summary>
      {error && <p className="aviso" role="alert">{error}</p>}
      {!h && !error && abierto && <p className="ayuda">Leyendo…</p>}
      {h && (
        <>
          {h.precios.length > 0 && <p><strong>Precio:</strong> {h.precios.map((p) => `${precio(p.precio)} (${diaCorto(p.momento)})`).join(' → ')}{h.dias_mismo_precio != null && <> · <strong>{h.dias_mismo_precio}</strong> {h.dias_mismo_precio === 1 ? 'día' : 'días'} sin moverse</>}</p>}
          <ol className="linea-tiempo" tabIndex={0} aria-label="Todo lo que le pasó, lo más nuevo primero">
            {h.hechos.map((x, i) => (
              <li key={i}><small>{cuando(x.momento)}{x.quien ? ` · ${x.quien}` : ''}</small><br />{x.que}{x.campo && !['precio', 'estado'].includes(x.tipo) ? `: ${NOMBRES_CAMPO[x.campo] ?? x.campo}` : ''}
                {x.antes != null || (x.despues != null && x.tipo !== 'alta') ? ` · ${dato(x.antes)} → ${dato(x.despues)}` : ''}</li>
            ))}
          </ol>
          {h.total > h.hechos.length && <p className="ayuda">Los últimos {h.hechos.length} de {h.total}: el resto está en «Datos y auditoría», en la bitácora completa.</p>}
        </>
      )}
    </details>
  )
}

export function Datos({ c }: { c: ConfigServidor }) {
  const [abierto, setAbierto] = useState(false)
  const [dias, setDias] = useState<number>(30)
  const [k, setK] = useState<Indicadores | null>(null)
  const [error, setError] = useState('')
  const [conjunto, setConjunto] = useState<string>('vehiculos')
  const [bajando, setBajando] = useState('')
  const [hecho, setHecho] = useState('')
  const rango = dias ? `desde=${fechaHace(dias - 1)}` : ''

  useEffect(() => {
    if (!abierto) return
    let vivo = true
    setError('')
    pedirJson<Indicadores>(c, `/catalogo/datos/indicadores?${rango}`).then((x) => { if (vivo) setK(x) }, (e: Error) => {
      if (vivo) setError(/404|no existe|Not Found/i.test(e.message) ? 'El servidor del negocio todavía no tiene esta función: se actualiza solo en unos minutos (o «autopublicador actualizar»).' : `No se pudieron leer los datos: ${e.message}`)
    })
    return () => { vivo = false }
  }, [abierto, c, rango])

  async function descargar(formato: 'xlsx' | 'csv' | 'json') {
    setBajando(formato); setHecho('')
    try {
      const r = await fetch(`${c.url.replace(/\/+$/, '')}/catalogo/datos/exportar?formato=${formato}&conjunto=${conjunto}&${rango}`, { headers: cabecerasServidor(c) })
      if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? `El servidor respondió ${r.status}`)
      const nombre = /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') ?? '')?.[1] ?? `autopublicador-datos.${formato}`
      const res = await entregarArchivo(await r.blob(), nombre, false, r.headers.get('Content-Type')?.split(';')[0] ?? 'application/octet-stream')
      setHecho(res === 'cancelado' ? '' : `Listo: ${nombre}. La descarga quedó anotada en la bitácora.`)
    } catch (e) { setHecho(`No se pudo descargar: ${(e as Error).message}`) } finally { setBajando('') }
  }

  const f = k?.flujo, inv = k?.inventario
  return (
    <details className="tarjeta datos-negocio" onToggle={(e) => setAbierto((e.target as HTMLDetailsElement).open)}>
      <summary>Datos y auditoría</summary>
      <p className="ayuda">Todo lo que pasa en el catálogo queda en una bitácora con fecha y hora (ingresos, precios, estados, fotos, consultas, PDF…). Aquí ves los indicadores y descargas los datos para revisarlos en Excel.</p>
      <div className="pestanas" role="radiogroup" aria-label="Período">
        {PERIODOS.map((p) => (
          <button key={p.dias} type="button" role="radio" aria-checked={dias === p.dias} className={`pestana${dias === p.dias ? ' activa' : ''}`} onClick={() => setDias(p.dias)}>{p.nombre}</button>
        ))}
      </div>
      {error && <p className="aviso" role="alert">{error}</p>}
      {!k && !error && abierto && <p className="ayuda">Calculando…</p>}
      {k && f && inv && (
        <>
          <p className="ayuda periodo-datos">Del {k.periodo.desde.split('-').reverse().join('/')} al {k.periodo.hasta.split('-').reverse().join('/')} ({k.periodo.dias} {k.periodo.dias === 1 ? 'día' : 'días'}).</p>
          {k.tablero && <><h3>Tablero</h3><Tablero filas={k.tablero} /></>}
          {k.por_atender && <><h3>Por atender</h3><ListaPorAtender filas={k.por_atender} habitual={k.rebaja_habitual_pct} /></>}
          <h3>Inventario hoy</h3>
          <div className="cifras">
            <Cifra valor={String(inv.disponibles)} nombre="Disponibles" detalle={inv.reservados ? `${inv.reservados} reservados` : undefined} />
            <Cifra valor={precio(inv.valor_disponible)} nombre="Valor disponible" detalle={inv.precio_mediano != null ? `mediana ${precio(inv.precio_mediano)}` : undefined} />
            <Cifra valor={num(inv.antiguedad_mediana, ' días')} nombre="Tiempo en el catálogo" detalle="mediana de los disponibles" />
            <Cifra valor={String(inv.estancados_60)} nombre="Más de 60 días" detalle={inv.estancados_90 ? `${inv.estancados_90} con más de 90` : 'sin venderse'} />
          </div>
          <h3>En el período</h3>
          <div className="cifras">
            <Cifra valor={String(f.ingresados)} nombre="Ingresados" detalle={`${num(f.ingresos_por_dia)} por día`} />
            <Cifra valor={String(f.vendidos)} nombre="Vendidos" detalle={`${num(f.ventas_por_semana)} por semana`} />
            <Cifra valor={num(f.dias_venta_mediana, ' días')} nombre="Hasta venderse" detalle={f.dias_venta_promedio != null ? `promedio ${num(f.dias_venta_promedio)}` : 'mediana'} />
            <Cifra valor={pct(f.conversion)} nombre="Vendidos / ingresados" />
            <Cifra valor={String(f.rebajas)} nombre="Rebajas" detalle={f.rebaja_promedio_pct != null ? `${num(f.rebaja_promedio_pct)} % en promedio` : undefined} />
            <Cifra valor={precio(f.monto_vendido)} nombre="Monto vendido" />
          </div>
          {k.diario.length > 1 && <Grafico dias={k.diario} />}
          {k.marcas.length > 0 && (
            <div className="tabla-datos" role="region" aria-label="Por marca" tabIndex={0}>
              <table>
                <caption>Por marca</caption>
                <thead><tr><th scope="col">Marca</th><th scope="col">Ingresados</th><th scope="col">Vendidos</th><th scope="col">En el catálogo</th><th scope="col">Días hasta venderse</th></tr></thead>
                <tbody>
                  {k.marcas.slice(0, 8).map((m) => (
                    <tr key={m.marca}><th scope="row">{m.marca}</th><td>{m.ingresados}</td><td>{m.vendidos}</td><td>{m.en_catalogo}</td><td>{num(m.dias_venta_promedio)}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <h3>Calidad y equipo</h3>
          <ul className="lista-datos">
            <li>Fichas completas en promedio: <strong>{num(k.calidad.completitud_promedio, ' %')}</strong>{k.calidad.sin_fotos ? <> · <strong>{k.calidad.sin_fotos}</strong> sin fotos ({k.calidad.sin_fotos_placas.slice(0, 6).join(', ')}{k.calidad.sin_fotos > 6 ? '…' : ''})</> : null}{k.calidad.pocas_fotos ? <> · {k.calidad.pocas_fotos} con menos de 5 fotos</> : null}</li>
            <li>Placas consultadas: <strong>{k.consultas.placas}</strong> ({k.consultas.total} consultas) · entraron al catálogo: <strong>{k.consultas.al_catalogo}</strong> ({pct(k.consultas.conversion)})</li>
            <li>Publicaciones generadas: <strong>{k.uso.publicacion_generada}</strong> · textos copiados: {k.uso.texto_copiado} · PDF del catálogo: <strong>{k.uso.pdf_generado}</strong></li>
            {k.cargas?.map((x) => <li key={x.quien}>Cargados por {x.quien}: <strong>{x.vehiculos}</strong> · fichas completas {num(x.completitud, ' %')}{x.incompletos.length > 0 && <> · por completar: {x.incompletos.slice(0, 8).join(', ')}{x.incompletos.length > 8 ? '…' : ''}</>}</li>)}
            {k.fuentes.length > 0 && <li>Fuentes oficiales: {k.fuentes.map((x) => `${x.fuente} ${pct(x.exito)} con respuesta${x.ms_promedio != null ? ` (${num(x.ms_promedio / 1000)} s)` : ''}`).join(' · ')}</li>}
            <li>Acciones del equipo: <strong>{k.actividad.acciones}</strong> desde {k.actividad.dispositivos.length} {k.actividad.dispositivos.length === 1 ? 'teléfono' : 'teléfonos'}</li>
            {f.vendidos_sin_fecha > 0 && <li>{f.vendidos_sin_fecha} vendidos se marcaron antes de que existiera la bitácora: no tienen día de venta y no cuentan en «Hasta venderse».</li>}
          </ul>
          <p className="ayuda">Bitácora: {k.bitacora.eventos.toLocaleString('es-EC')} hechos{k.bitacora.reconstruidos ? ` (${k.bitacora.reconstruidos} reconstruidos del historial anterior)` : ''}.</p>
        </>
      )}
      <div className="descargas-datos">
        <h3>Descargar para auditar</h3>
        <button type="button" className="boton principal" disabled={!!bajando} onClick={() => void descargar('xlsx')}>{bajando === 'xlsx' ? 'Preparando…' : 'Descargar Excel completo'}</button>
        <p className="ayuda">Un libro con todo el período: resumen, días, vehículos, ventas, precios, marcas, consultas, la bitácora y un diccionario que explica cada columna.</p>
        <label className="campo"><span>O solo una tabla</span>
          <select className="entrada" value={conjunto} onChange={(e) => setConjunto(e.target.value)}>
            {CONJUNTOS.map(([v, n]) => <option key={v} value={v}>{n}</option>)}
          </select>
        </label>
        <div className="fila botones">
          <button type="button" className="boton secundario" disabled={!!bajando} onClick={() => void descargar('csv')}>{bajando === 'csv' ? 'Preparando…' : 'CSV (Excel)'}</button>
          <button type="button" className="boton secundario" disabled={!!bajando} onClick={() => void descargar('json')}>{bajando === 'json' ? 'Preparando…' : 'JSON'}</button>
        </div>
        {hecho && <p className="ayuda" role="status">{hecho}</p>}
      </div>
    </details>
  )
}
