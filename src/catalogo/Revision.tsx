// Informe de «pasar al servidor» y revisión del catálogo compartido: posibles duplicados (misma placa escrita de dos
// formas) y fotos casi iguales. Nada se une ni se borra solo: cada acción la confirma la persona y, antes de unir, el
// servidor guarda una copia de la base.
import { useState } from 'react'
import { idDispositivo, type ConfigServidor } from '../servicios/servidorPropio'
import { completarHuellas, type FotoServidor, type InformeMigracion } from './migracion'

interface Duplicado { placas: string[]; mismoVehiculo: boolean; detalle: { placa: string; fotos: number; precio: number; vehiculo: string }[] }
interface Revision {
  duplicados: Duplicado[]
  fotosParecidas: { placa: string; a: FotoServidor; b: FotoServidor; distancia: number }[]
  archivosFaltantes: unknown[]; archivosHuerfanos: unknown[]; fotosSinVehiculo: string[]; fotosSinHuella: number; unidades: number; fotos: number
}

const lista = (xs: string[]) => (xs.length ? xs.join(', ') : '—')

export function InformeMigracionVista({ informe: i }: { informe: InformeMigracion }) {
  const v = i.vehiculos, f = i.fotos
  return (
    <div className="informe-migracion" role="status">
      <p><strong>{!i.terminado ? '⏸ Paso incompleto (puedes repetirlo: no duplica nada)' : i.errores.length || f.fallidas ? `⚠ Paso terminado con ${i.errores.length + f.fallidas} problema(s): revísalos abajo y repítelo (no duplica nada)` : '✔ Paso terminado sin problemas'}</strong> · {new Date(i.fecha).toLocaleString('es-EC')}</p>
      <ul>
        <li>Vehículos en este teléfono: <strong>{v.detectados}</strong> · nuevos en el servidor: <strong>{v.nuevos.length}</strong> · ya estaban: <strong>{v.yaEstaban.length}</strong></li>
        {v.completados.length > 0 && <li>Datos completados: {v.completados.map((c) => `${c.placa} (${c.campos.join(', ')})`).join(' · ')}</li>}
        <li>Fotos en este teléfono: <strong>{f.detectadas}</strong> · subidas: <strong>{f.subidas}</strong> (verificadas: {f.verificadas}) · ya estaban: <strong>{f.yaEstaban}</strong> · casi iguales a una del servidor (no se subieron, siguen aquí): <strong>{f.parecidas}</strong>{f.fallidas ? <> · <span className="error-texto">fallidas: {f.fallidas}</span></> : null}</li>
        {(v.quitados?.length ?? 0) > 0 && <li>Se quitaron en el servidor y no se volvieron a subir (están en «Quitados»): {v.quitados!.join(' · ')}</li>}
        {v.revisar.length > 0 && <li>⚠ Para revisar (placa escrita de otra forma): {v.revisar.map((r) => `${r.placa} ≈ ${r.parecidaA}`).join(' · ')}</li>}
        {v.conflictos.length > 0 && (
          <li>Datos distintos (se conservó el del servidor): {v.conflictos.map((c) => `${c.placa} ${c.campo}: servidor «${String(c.servidor)}», este teléfono «${String(c.recibido)}»`).join(' · ')}</li>
        )}
        {i.errores.length > 0 && <li className="error-texto">Errores: {lista(i.errores)}</li>}
      </ul>
    </div>
  )
}

export function RevisionCatalogo({ c, alCambiar }: { c: ConfigServidor; alCambiar: () => void }) {
  const [rev, setRev] = useState<Revision | null>(null)
  const [paso, setPaso] = useState('')
  const [aviso, setAviso] = useState('')
  const [queda, setQueda] = useState<Record<string, string>>({})
  const base = c.url.replace(/\/+$/, '')
  async function pedir<T>(ruta: string, init: RequestInit = {}): Promise<T> {
    const r = await fetch(base + ruta, { ...init, headers: { 'X-Clave': c.clave, 'X-Dispositivo': idDispositivo(), ...(init.headers as Record<string, string>) } })
    const j = await r.json().catch(() => null)
    if (!r.ok) throw new Error(j?.error ?? `El servidor respondió ${r.status}`)
    return j as T
  }
  async function revisar(limpiar = true) {
    if (limpiar) setAviso('')
    try {
      setPaso('Revisando…')
      const cat = await pedir<{ fotos: Record<string, FotoServidor[]> }>('/catalogo')
      const sinHuella = Object.values(cat.fotos).flat().filter((f) => !f.huella)
      if (sinHuella.length) await completarHuellas(c, sinHuella, setPaso)
      setRev(await pedir<Revision>('/catalogo/revision'))
    } catch (e) { setAviso(`No se pudo revisar: ${(e as Error).message}`) } finally { setPaso('') }
  }
  // Por defecto se queda el registro con más fotos (el más completo); la persona puede elegir el otro
  const elegida = (d: Duplicado) => queda[d.placas.join()] ?? [...d.detalle].sort((x, y) => y.fotos - x.fotos)[0].placa
  async function unir(d: Duplicado) {
    const a = elegida(d), de = d.placas.find((p) => p !== a)!
    if (!confirm(`¿Unir ${de} en ${a}?\n\n${a} se queda con sus datos y fotos, recibe lo que le falte de ${de} (las fotos idénticas no se duplican) y ${de} desaparece del catálogo.\n\nAntes se guarda una copia de la base en el servidor.`)) return
    try {
      const inf = await pedir<{ fotosMovidas: number; fotosRepetidas: number; completados: string[] }>('/catalogo/unir', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ de, a, confirmado: true }) })
      alCambiar(); await revisar(false)
      setAviso(`✔ ${de} unido en ${a}: ${inf.fotosMovidas} fotos pasadas, ${inf.fotosRepetidas} idénticas no duplicadas${inf.completados.length ? `, datos completados: ${inf.completados.join(', ')}` : ''}.`)
    } catch (e) { setAviso(`No se pudo unir: ${(e as Error).message}`) }
  }
  async function quitar(f: FotoServidor) {
    if (!confirm(`¿Quitar esta foto de ${f.placa}? Es casi igual a otra que se queda.`)) return
    try { await pedir(`/fotos/${f.placa}/${f.id}`, { method: 'DELETE' }); alCambiar(); await revisar(false); setAviso(`✔ Foto quitada de ${f.placa}.`) } catch (e) { setAviso(`No se pudo quitar: ${(e as Error).message}`) }
  }
  const limpio = rev && !rev.duplicados.length && !rev.fotosParecidas.length && !rev.archivosFaltantes.length && !rev.fotosSinVehiculo.length
  return (
    <section className="tarjeta revision-catalogo" aria-labelledby="t-revision">
      <h2 id="t-revision">Revisión del catálogo compartido</h2>
      <p className="ayuda">Busca vehículos repetidos (la misma placa escrita de dos formas) y fotos casi iguales. Nada se une ni se borra sin que lo confirmes.</p>
      <button type="button" className="boton secundario" disabled={!!paso} onClick={() => void revisar()}>{paso || (rev ? 'Revisar otra vez' : 'Revisar duplicados y fotos repetidas')}</button>
      {aviso && <p className="aviso" role="status">{aviso}</p>}
      {rev && (
        <div className="resultado-revision">
          <p className="ayuda">{rev.unidades} vehículos · {rev.fotos} fotos en el servidor.</p>
          {limpio && <p className="aviso ok">✔ Sin duplicados ni fotos repetidas.</p>}
          {rev.duplicados.map((d) => (
            <div key={d.placas.join()} className="duplicado">
              <p><strong>Posible duplicado:</strong> {d.detalle.map((x) => `${x.placa} (${x.vehiculo}, ${x.fotos} fotos, $${x.precio})`).join(' y ')}{d.mismoVehiculo ? ' — los datos oficiales coinciden.' : ' — ⚠ los datos oficiales NO coinciden: revisa antes de unir.'}</p>
              <label className="campo">
                <span>Se queda</span>
                <select value={elegida(d)} onChange={(e) => setQueda((q) => ({ ...q, [d.placas.join()]: e.target.value }))}>
                  {d.placas.map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
              </label>
              <button type="button" className="boton principal" onClick={() => void unir(d)}>Unir (con copia previa)</button>
            </div>
          ))}
          {rev.fotosParecidas.map((p) => (
            <div key={p.a.id + p.b.id} className="parecidas">
              <p><strong>Fotos casi iguales en {p.placa}</strong> (diferencia {p.distancia} de 64): quita la que sobre.</p>
              <div className="pares">
                {[p.a, p.b].map((f) => (
                  <figure key={f.id}>
                    <img src={base + f.url} alt={`Foto de ${f.placa}`} loading="lazy" crossOrigin="anonymous" />
                    <button type="button" className="boton secundario" onClick={() => void quitar(f)}>Quitar esta</button>
                  </figure>
                ))}
              </div>
            </div>
          ))}
          {(rev.archivosFaltantes.length > 0 || rev.fotosSinVehiculo.length > 0) && (
            <p className="aviso">Para el administrador: {rev.archivosFaltantes.length} fotos sin archivo · fotos de placas sin vehículo: {lista(rev.fotosSinVehiculo)}.</p>
          )}
        </div>
      )}
    </section>
  )
}
