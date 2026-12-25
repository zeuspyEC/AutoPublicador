// Equipo del catálogo (v0.43, SEG-10 y CAT-09, decidido por el dueño el 2026-12-20): con qué rol entró este teléfono, los
// vendedores (cada uno con su enlace, que el administrador crea y revoca) y lo privado del administrador: cómo ingresó cada
// vehículo (compra, consignación, parte de pago, devolución) y los pagos a los dueños de las consignaciones vendidas.
// El servidor decide qué puede hacer cada uno (servidor.py, «solo_admin»); aquí solo se esconde lo que no le toca.
// Lo privado nunca va al catálogo que ve el equipo, al PDF ni al anuncio: vive en otra tabla y en otra ruta del servidor.
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react'
import { Copiar } from '../componentes/Copiar'
import { fechaCorta, precio } from '../dominio/formato'
import {
  configServidor, enlaceVendedor, identidadGuardada, pedirIdentidad, pedirJson, type ConfigServidor, type Identidad,
} from '../servicios/servidorPropio'
import type { EstadoConexion } from './repositorio'
import { fechaHace } from './Datos'
import { precioDeTexto, problemaPrecio } from './inventario'

// ── Rol de este teléfono ──
/** Sin servidor (solo en este teléfono) el dueño del teléfono puede todo. */
const LOCAL: Identidad = { rol: 'admin', nombre: '' }

/** Rol con el que entró este teléfono: el guardado al instante (sirve sin conexión) y el del servidor al conectarse. null
 *  mientras no se sabe: lo que es solo del administrador queda escondido hasta saberlo. */
export function useIdentidad(conServidor: boolean, conexion: EstadoConexion): Identidad | null {
  const [ident, setIdent] = useState<Identidad | null>(() => (conServidor ? identidadGuardada() : LOCAL))
  useEffect(() => {
    if (!conServidor) { setIdent(LOCAL); return }
    const c = configServidor()
    setIdent(identidadGuardada(c))
    if (!c || conexion !== 'conectado') return
    let vivo = true
    pedirIdentidad(c).then((i) => { if (vivo) setIdent(i) }, () => undefined) // sin respuesta: sigue el guardado
    return () => { vivo = false }
  }, [conServidor, conexion])
  return ident
}

/** ¿Este teléfono entró como administrador? (para esconder lo que no le toca a un vendedor) */
export const RolCtx = createContext(true)
export const useEsAdmin = () => useContext(RolCtx)

/** Un día «AAAA-MM-DD» con `fechaCorta` (a mediodía: a medianoche UTC saldría el día anterior en Ecuador). */
const dia = (iso: string) => fechaCorta(`${iso.slice(0, 10)}T12:00:00`)
const diasHasta = (iso: string) => Math.round((Date.parse(`${iso}T00:00:00Z`) - Date.parse(`${fechaHace(0)}T00:00:00Z`)) / 86400e3)

// ── Vendedores ──
/** `delServidor`: la clave con que el propio servidor rehace el catálogo (servidor-local/dibujante.py); quitarle el acceso lo apaga. */
interface Vendedor { id: string; nombre: string; creado: string; revocado: string | null; delServidor?: boolean }

/** «Vendedores» (solo el administrador): crear uno da SU enlace una sola vez (para mandarlo por WhatsApp); revocar lo
 *  desconecta al instante. */
export function Vendedores({ c }: { c: ConfigServidor }) {
  const [lista, setLista] = useState<Vendedor[] | null>(null)
  const [nombre, setNombre] = useState('')
  const [nuevo, setNuevo] = useState<{ nombre: string; enlace: string } | null>(null)
  const [error, setError] = useState('')
  const [trabajando, setTrabajando] = useState(false)
  const cargar = useCallback(() => { pedirJson<Vendedor[]>(c, '/catalogo/vendedores').then(setLista, (e: Error) => setError(e.message)) }, [c])

  async function crear() {
    setError(''); setTrabajando(true)
    try {
      const r = await pedirJson<{ vendedor: Vendedor; clave: string }>(c, '/catalogo/vendedores', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ nombre }) })
      setNuevo({ nombre: r.vendedor.nombre, enlace: enlaceVendedor(c, r.clave) })
      setNombre('')
      cargar()
    } catch (e) { setError((e as Error).message) } finally { setTrabajando(false) }
  }
  async function revocar(v: Vendedor) {
    if (!confirm(v.delServidor ? `¿Quitarle el acceso a ${v.nombre}? El servidor dejará de rehacer solo el catálogo en PDF, las fichas y las fotos con precio: los armará AutoPublicador cuando lo abras. Se vuelve a encender en «Fotos automáticas».`
      : `¿Quitarle el acceso a ${v.nombre}? Su enlace deja de funcionar al instante. Lo que ya hizo queda en el catálogo y en la bitácora.`)) return
    setError('')
    try { await pedirJson(c, `/catalogo/vendedores/${v.id}`, { method: 'DELETE' }); cargar() } catch (e) { setError((e as Error).message) }
  }
  const activos = lista?.filter((v) => !v.revocado) ?? []
  const revocados = lista?.filter((v) => v.revocado) ?? []
  const whatsapp = nuevo && `https://wa.me/?text=${encodeURIComponent(`Hola ${nuevo.nombre}: este es tu acceso al catálogo de vehículos (no lo compartas). Ábrelo en tu celular: ${nuevo.enlace}`)}`
  return (
    <details className="tarjeta vendedores" onToggle={(e) => { if ((e.target as HTMLDetailsElement).open) cargar() }}>
      <summary>Vendedores</summary>
      <p className="ayuda">Tu enlace es el del <strong>administrador</strong>: no lo compartas. A cada vendedor créale el suyo: puede agregar vehículos y fotos, cambiar precios y marcar reservado o vendido. Quitar vehículos, «Quitados», «Datos y auditoría», los vendedores y los ingresos son solo tuyos. Si alguien deja de trabajar contigo, quítale el acceso y su enlace deja de funcionar al instante.</p>
      <div className="fila botones">
        <label className="campo"><span>Nombre del vendedor</span>
          <input className="entrada" value={nombre} maxLength={40} onChange={(e) => setNombre(e.target.value)} placeholder="Ej.: Juan Pérez" onKeyDown={(e) => { if (e.key === 'Enter' && nombre.trim()) void crear() }} />
        </label>
        <button type="button" className="boton principal" disabled={!nombre.trim() || trabajando} onClick={() => void crear()}>{trabajando ? 'Creando…' : 'Crear su enlace'}</button>
      </div>
      {nuevo && (
        <div className="aviso enlace-vendedor" role="status">
          <p><strong>Enlace de {nuevo.nombre}</strong>: se muestra <strong>una sola vez</strong>. Mándaselo ahora; si se pierde, quítale el acceso y créale otro.</p>
          <p className="texto-enlace">{nuevo.enlace}</p>
          <div className="fila botones">
            <Copiar texto={nuevo.enlace} etiqueta="Copiar enlace" principal />
            <a className="boton secundario" href={whatsapp!} target="_blank" rel="noreferrer">Enviar por WhatsApp</a>
            <button type="button" className="enlace" onClick={() => setNuevo(null)}>Listo</button>
          </div>
        </div>
      )}
      {error && <p className="aviso" role="alert">{error}</p>}
      {lista && (
        <ul className="lista-vendedores">
          {activos.every((v) => v.delServidor) && <li className="ayuda">Todavía no hay vendedores: solo tú entras.</li>}
          {activos.map((v) => (
            <li key={v.id}><span><strong>{v.nombre}</strong> <small className="ayuda">{v.delServidor ? 'la usa el servidor para rehacer solo el catálogo, las fichas y las fotos con precio' : `desde ${dia(v.creado)}`}</small></span>
              <button type="button" className="boton peligro" onClick={() => void revocar(v)}>Quitar acceso</button></li>
          ))}
          {revocados.length > 0 && <li className="ayuda">Sin acceso: {revocados.map((v) => v.nombre).join(', ')}</li>}
        </ul>
      )}
    </details>
  )
}

// ── Ingresos (CAT-09) ──
export type FormaIngreso = 'compra' | 'consignacion' | 'parte-de-pago'
export interface Ingreso {
  forma: FormaIngreso; devolucion?: boolean; notas?: string
  comision?: number; adelanto?: number; dueno?: string; telefonoDueno?: string; pagadoAlDueno?: string // consignación
  placaCambio?: string; diferencia?: number // parte de pago
  actualizado?: string
}
export interface PagoDueno {
  placa: string; vehiculo: string | null; dueno?: string; telefonoDueno?: string; vendido: string; pagarEl: string; pagado: string | null
  precio: number; comision: number; adelanto: number; aPagar: number
}
interface DatosPrivados { ingresos: Record<string, Ingreso>; pagos: PagoDueno[]; minimos?: Record<string, number> /* falta en un servidor anterior al contrato 15 */ }
interface Privado extends DatosPrivados { guardarMinimo: (placa: string, precio: number | null) => Promise<void>; guardar: (placa: string, i: Ingreso | null) => Promise<void>; error: string }
const IngresosCtx = createContext<Privado | null>(null)
export const NOMBRE_FORMA: Record<FormaIngreso, string> = { compra: 'Compra (del patio)', consignacion: 'Consignación', 'parte-de-pago': 'Parte de pago' }
export const COMISION_MAXIMA = 300

/** Lo privado del administrador, para todo el catálogo. `version` cambia cuando cambia el catálogo (p. ej., algo se vendió:
 *  aparece su pago al dueño). Siempre envuelve la página (sin `c`, inactivo): si se pusiera o quitara al saberse el rol, React
 *  volvería a montar toda la página y se perdería lo que se está escribiendo. */
export function IngresosProveedor({ c, version, children }: { c: ConfigServidor | null; version: string; children: ReactNode }) {
  const [d, setD] = useState<DatosPrivados>({ ingresos: {}, pagos: [] })
  const [error, setError] = useState('')
  const cargar = useCallback(async () => {
    if (!c) return
    await pedirJson<unknown>(c, '/catalogo/ingresos')
      .then((x) => {
        const d = privadoValido(x)
        if (d) { setD(d); setError('') } else setError('No se pudieron leer los ingresos: la respuesta no es la del servidor del negocio.')
      }, (e: Error) => setError(`No se pudieron leer los ingresos: ${e.message}`))
  }, [c])
  useEffect(() => { void cargar() }, [cargar, version])
  const guardar = useCallback(async (placa: string, i: Ingreso | null) => {
    if (!c) return
    await pedirJson(c, `/catalogo/ingresos/${placa}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(i ?? {}) })
    await cargar()
  }, [c, cargar])
  const guardarMinimo = useCallback(async (placa: string, precioMinimo: number | null) => {
    if (!c) return
    await pedirJson(c, `/catalogo/minimos/${placa}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ precioMinimo }) })
    await cargar()
  }, [c, cargar])
  return <IngresosCtx.Provider value={c ? { ...d, guardar, guardarMinimo, error } : null}>{children}</IngresosCtx.Provider>
}

/** La respuesta de /catalogo/ingresos con la forma esperada, o null (datos dañados o de otro lado: no se usan). */
export function privadoValido(x: unknown): DatosPrivados | null {
  const r = x as { ingresos?: unknown; pagos?: unknown; minimos?: unknown } | null
  if (!r || typeof r !== 'object' || !r.ingresos || typeof r.ingresos !== 'object' || Array.isArray(r.ingresos) || !Array.isArray(r.pagos)) return null
  const ingresos = Object.fromEntries(Object.entries(r.ingresos as Record<string, Ingreso>).filter(([, i]) => !!i && typeof i === 'object' && i.forma in NOMBRE_FORMA))
  const pagos = (r.pagos as PagoDueno[]).filter((p) => !!p && typeof p.placa === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(String(p.pagarEl)) && /^\d{4}-\d{2}-\d{2}$/.test(String(p.vendido))
    && [p.precio, p.comision, p.adelanto, p.aPagar].every((n) => typeof n === 'number' && Number.isFinite(n)))
  if (!r.minimos || typeof r.minimos !== 'object' || Array.isArray(r.minimos)) return { ingresos, pagos }
  return { ingresos, pagos, minimos: Object.fromEntries(Object.entries(r.minimos as Record<string, number>).filter(([, n]) => typeof n === 'number' && n > 0)) }
}

const monto = (t: string) => (t.trim() === '' ? undefined : Number(t.replace(/[^\d.]/g, '')))

/** «Precio mínimo» en la ficha: hasta dónde se puede bajar. Solo lo ve el administrador (y Órbita, si entra con su clave). */
export function MinimoVehiculo({ placa, precioActual }: { placa: string; precioActual: number }) {
  const p = useContext(IngresosCtx)
  const guardado = p?.minimos?.[placa]
  const [txt, setTxt] = useState<string | null>(null)
  const [estado, setEstado] = useState('')
  if (!p?.minimos) return null
  const escrito = txt ?? (guardado ? String(guardado) : '')
  const n = precioDeTexto(escrito)
  const problema = !escrito.trim() ? '' : problemaPrecio(escrito) || (!(n > 0) ? 'Escribe un monto mayor que 0.' : n > precioActual ? `No puede ser mayor que el precio (${precio(precioActual)}).` : '')
  async function guardar() {
    setEstado('Guardando…')
    try { await p!.guardarMinimo(placa, escrito.trim() ? n : null); setTxt(null); setEstado(escrito.trim() ? 'Guardado.' : 'Quitado.') } catch (e) { setEstado((e as Error).message) }
  }
  return (
    <fieldset className="campo minimo-privado">
      <legend>Precio mínimo <small>(privado: solo tú lo ves; nunca sale en el PDF ni en el anuncio)</small></legend>
      <label className="campo"><span>Hasta cuánto se puede bajar</span>
        <input className="entrada" inputMode="decimal" value={escrito} placeholder="Sin anotar" aria-invalid={!!problema} onChange={(e) => { setTxt(e.target.value); setEstado('') }} />
      </label>
      {problema && <p className="aviso" role="alert">{problema}{txt === null ? ' Mientras tanto no se usa: escribe uno nuevo.' : ''}</p>}
      <div className="fila botones">
        <button type="button" className="boton secundario" disabled={txt === null || !!problema || (!escrito.trim() && !guardado)} onClick={() => void guardar()}>{escrito.trim() || !guardado ? 'Guardar mínimo' : 'Quitar el mínimo'}</button>
        {estado && <span className="ayuda" role="status">{estado}</span>}
      </div>
    </fieldset>
  )
}

/** «Cómo ingresó» en la ficha de un vehículo: solo lo ve el administrador. Se guarda con su botón (no al escribir). */
export function IngresoVehiculo({ placa }: { placa: string }) {
  const p = useContext(IngresosCtx)
  const guardado = p?.ingresos[placa]
  const [f, setF] = useState<Partial<Ingreso>>(guardado ?? {})
  const [txt, setTxt] = useState<Record<string, string>>({})
  const [estado, setEstado] = useState('')
  useEffect(() => { setF(guardado ?? {}); setTxt({}) }, [guardado])
  if (!p) return null
  const num = (k: 'comision' | 'adelanto' | 'diferencia') => txt[k] ?? (f[k] != null ? String(f[k]) : '')
  const poner = (k: 'comision' | 'adelanto' | 'diferencia', v: string) => { setTxt((t) => ({ ...t, [k]: v })); setF((x) => ({ ...x, [k]: monto(v) })) }
  const comisionMal = f.forma === 'consignacion' && (f.comision ?? 0) > COMISION_MAXIMA

  async function guardar() {
    setEstado('Guardando…')
    // Solo los datos de su forma (el servidor rechaza los que no van)
    const base = { forma: f.forma!, ...(f.devolucion ? { devolucion: true } : {}), ...(f.notas?.trim() ? { notas: f.notas.trim() } : {}) }
    const i: Ingreso = f.forma === 'consignacion'
      ? { ...base, comision: f.comision, adelanto: f.adelanto, dueno: f.dueno?.trim() || undefined, telefonoDueno: f.telefonoDueno?.trim() || undefined, pagadoAlDueno: f.pagadoAlDueno || undefined }
      : f.forma === 'parte-de-pago' ? { ...base, placaCambio: f.placaCambio?.trim() || undefined, diferencia: f.diferencia } : base
    try { await p!.guardar(placa, f.forma ? i : null); setEstado('Guardado.') } catch (e) { setEstado((e as Error).message) }
  }
  return (
    <fieldset className="campo ingreso-privado">
      <legend>Cómo ingresó <small>(privado: solo tú lo ves; nunca sale en el PDF ni en el anuncio)</small></legend>
      <div className="campos-negocio">
        <label className="campo"><span>Forma de ingreso</span>
          <select className="entrada" value={f.forma ?? ''} onChange={(e) => { setF((x) => ({ ...x, forma: (e.target.value || undefined) as FormaIngreso | undefined })); setEstado('') }}>
            <option value="">Sin anotar</option>
            {(Object.keys(NOMBRE_FORMA) as FormaIngreso[]).map((k) => <option key={k} value={k}>{NOMBRE_FORMA[k]}</option>)}
          </select>
        </label>
        {f.forma && <label className="opcion-cat"><input type="checkbox" checked={!!f.devolucion} onChange={(e) => setF((x) => ({ ...x, devolucion: e.target.checked }))} /> Es una devolución (un cliente lo devolvió)</label>}
      </div>
      {f.forma === 'consignacion' && (
        <div className="campos-negocio">
          <label className="campo"><span>Comisión (fija, hasta $300)</span><input className="entrada" inputMode="decimal" value={num('comision')} onChange={(e) => poner('comision', e.target.value)} placeholder="300" /></label>
          <label className="campo"><span>Adelanto al dueño</span><input className="entrada" inputMode="decimal" value={num('adelanto')} onChange={(e) => poner('adelanto', e.target.value)} placeholder="0" /></label>
          <label className="campo"><span>Dueño</span><input className="entrada" maxLength={120} value={f.dueno ?? ''} onChange={(e) => setF((x) => ({ ...x, dueno: e.target.value }))} /></label>
          <label className="campo"><span>Teléfono del dueño</span><input className="entrada" inputMode="tel" maxLength={20} value={f.telefonoDueno ?? ''} onChange={(e) => setF((x) => ({ ...x, telefonoDueno: e.target.value }))} /></label>
          <label className="campo"><span>Pagado al dueño el</span><input className="entrada" type="date" value={f.pagadoAlDueno ?? ''} onChange={(e) => setF((x) => ({ ...x, pagadoAlDueno: e.target.value }))} /></label>
        </div>
      )}
      {f.forma === 'parte-de-pago' && (
        <div className="campos-negocio">
          <label className="campo"><span>Placa del vehículo recibido</span><input className="entrada" maxLength={10} value={f.placaCambio ?? ''} onChange={(e) => setF((x) => ({ ...x, placaCambio: e.target.value.toUpperCase() }))} /></label>
          <label className="campo"><span>Diferencia pagada</span><input className="entrada" inputMode="decimal" value={num('diferencia')} onChange={(e) => poner('diferencia', e.target.value)} /></label>
        </div>
      )}
      {f.forma && <label className="campo"><span>Notas</span><textarea className="entrada" rows={2} maxLength={500} value={f.notas ?? ''} onChange={(e) => setF((x) => ({ ...x, notas: e.target.value }))} /></label>}
      {comisionMal && <p className="aviso">La comisión es fija y va hasta $300.</p>}
      <div className="fila botones">
        <button type="button" className="boton secundario" disabled={comisionMal || (!f.forma && !guardado)} onClick={() => void guardar()}>{f.forma ? 'Guardar ingreso' : 'Quitar lo anotado'}</button>
        {estado && <span className="ayuda" role="status">{estado}</span>}
      </div>
    </fieldset>
  )
}

/** «Ingresos y pagos a dueños» (solo el administrador): cuántos entraron por cada forma y las consignaciones vendidas, con
 *  la fecha en que toca pagarle al dueño (40 días después de la venta) y cuánto. */
export function PagosDuenos() {
  const p = useContext(IngresosCtx)
  if (!p) return null
  const formas = Object.values(p.ingresos).reduce<Record<string, number>>((a, i) => ({ ...a, [i.forma]: (a[i.forma] ?? 0) + 1 }), {})
  const pendientes = p.pagos.filter((x) => !x.pagado)
  async function pagado(x: PagoDueno) {
    if (!confirm(`¿Marcar como pagado hoy a ${x.dueno || 'el dueño'} (${x.vehiculo ?? x.placa}): ${precio(x.aPagar)}?`)) return
    await p!.guardar(x.placa, { ...p!.ingresos[x.placa], pagadoAlDueno: fechaHace(0) }).catch((e: Error) => alert(e.message))
  }
  return (
    <details className="tarjeta pagos-duenos" open={pendientes.some((x) => diasHasta(x.pagarEl) <= 7)}>
      <summary>Ingresos y pagos a dueños {pendientes.length > 0 && <span className="por-subir">{pendientes.length} por pagar</span>}</summary>
      <p className="ayuda">Privado: solo tú lo ves. Cómo ingresó cada vehículo se anota en su ficha («Cómo ingresó»). {(Object.keys(NOMBRE_FORMA) as FormaIngreso[]).map((k) => `${NOMBRE_FORMA[k]}: ${formas[k] ?? 0}`).join(' · ')}.</p>
      {p.error && <p className="aviso">{p.error}</p>}
      {p.pagos.length === 0 ? <p className="ayuda">No hay consignaciones vendidas.</p> : (
        <ul className="lista-pagos">
          {p.pagos.map((x) => {
            const dias = diasHasta(x.pagarEl)
            return (
              <li key={x.placa} className={!x.pagado && dias < 0 ? 'vencido' : undefined}>
                <strong>{x.vehiculo ?? x.placa}</strong> · {x.dueno || 'dueño sin anotar'}{x.telefonoDueno ? ` (${x.telefonoDueno})` : ''}
                <br />Vendido el {dia(x.vendido)} · {precio(x.precio)} − comisión {precio(x.comision)}{x.adelanto ? ` − adelanto ${precio(x.adelanto)}` : ''} = <strong>{precio(x.aPagar)}</strong>
                <br />{x.pagado ? `Pagado el ${dia(x.pagado)}.` : <>Pagar el <strong>{dia(x.pagarEl)}</strong> ({dias === 0 ? 'hoy' : dias > 0 ? `en ${dias} días` : `vencido hace ${-dias} días`}) <button type="button" className="boton secundario" onClick={() => void pagado(x)}>Marcar pagado</button></>}
              </li>
            )
          })}
        </ul>
      )}
    </details>
  )
}
