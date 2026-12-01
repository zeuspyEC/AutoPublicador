import { X } from 'lucide-react'
import { Ico } from './Ico'
import { useState } from 'react'
import { BENEFICIOS_PREDETERMINADOS, UBICACION_PREDETERMINADA, type Ajustes as TAjustes, type Perfil } from '../dominio/tipos'
import { SERVIDOR_PLACAS } from '../servicios/placa'
import { servidorConsultas } from '../servicios/servidorPropio'
import { FormPerfil } from './FormPerfil'
import { Apariencia, RespuestasPropias, Respaldo } from './AjustesExtra'

interface Props {
  perfil: Perfil
  ajustes: TAjustes
  guardarPerfil: (p: Perfil) => void
  guardarAjustes: (a: TAjustes) => void
  borrarTodo: () => void
  restaurado: () => void // vuelve a leer todo lo guardado después de restaurar un respaldo
}

export function Ajustes({ perfil, ajustes, guardarPerfil, guardarAjustes, borrarTodo, restaurado }: Props) {
  const [nuevo, setNuevo] = useState('')
  const [servidor, setServidor] = useState(ajustes.servidorPlacas)
  const [servidorOk, setServidorOk] = useState('')
  const set = (a: Partial<TAjustes>) => guardarAjustes({ ...ajustes, ...a })

  return (
    <div className="ajustes">
      <Apariencia ajustes={ajustes} set={set} />

      <section className="tarjeta">
        <h2>Tu perfil</h2>
        <FormPerfil inicial={perfil} textoBoton="Guardar perfil" enVivo alGuardar={guardarPerfil} />
      </section>

      <section className="tarjeta">
        <h2>Ubicación</h2>
        <label className="campo">
          <span>Ubicación general (sin dirección exacta, para que te escriban)</span>
          <input value={ajustes.ubicacion} onChange={(e) => set({ ubicacion: e.target.value })} />
        </label>
        {ajustes.ubicacion !== UBICACION_PREDETERMINADA && (
          <button type="button" className="enlace" onClick={() => set({ ubicacion: UBICACION_PREDETERMINADA })}>Volver a «{UBICACION_PREDETERMINADA}»</button>
        )}
      </section>

      <section className="tarjeta">
        <h2>Beneficios que se ofrecen</h2>
        <p className="ayuda">Se incluyen en las descripciones. Marca los que aplican y edita el texto si lo necesitas. Las formas de pago son fijas en todas las plantillas: solo contado (efectivo o tarjeta), auto o moto como parte de pago y sin financiamiento.</p>
        <ul className="beneficios">
          {ajustes.beneficios.map((b, i) => (
            <li key={b.id}>
              <input type="checkbox" checked={b.activo} aria-label="Incluir"
                onChange={(e) => set({ beneficios: ajustes.beneficios.map((x, j) => (j === i ? { ...x, activo: e.target.checked } : x)) })} />
              <input value={b.texto} onChange={(e) => set({ beneficios: ajustes.beneficios.map((x, j) => (j === i ? { ...x, texto: e.target.value } : x)) })} />
              <button type="button" className="icono" title="Eliminar" onClick={() => set({ beneficios: ajustes.beneficios.filter((_, j) => j !== i) })} aria-label="Eliminar"><Ico i={X} /></button>
            </li>
          ))}
        </ul>
        <form className="fila" onSubmit={(e) => {
          e.preventDefault()
          if (nuevo.trim()) set({ beneficios: [...ajustes.beneficios, { id: `b${Date.now()}`, texto: nuevo.trim(), activo: true }] })
          setNuevo('')
        }}>
          <input value={nuevo} onChange={(e) => setNuevo(e.target.value)} placeholder="Nuevo beneficio…" />
          <button className="boton secundario" type="submit">Agregar</button>
        </form>
        <button type="button" className="enlace" onClick={() => set({ beneficios: BENEFICIOS_PREDETERMINADOS })}>Restaurar los beneficios originales</button>
      </section>

      <RespuestasPropias ajustes={ajustes} set={set} />


      <details className="tarjeta">
        <summary><strong>Consultas de placas (avanzado)</strong></summary>
        <p className="ayuda">
          Las placas se consultan en el servidor del negocio (si te conectaste con su clave en el catálogo) o en el servicio
          de consultas en la nube. Cambia esta dirección solo si te lo indican; vacía, la app usa la de siempre.
        </p>
        <form className="fila" onSubmit={(e) => { e.preventDefault(); setServidorOk(''); set({ servidorPlacas: servidor.trim().replace(/\/+$/, '') }) }}>
          <input value={servidor} onChange={(e) => setServidor(e.target.value)} placeholder={SERVIDOR_PLACAS ? 'Vacío = servidor de la app' : 'https://…workers.dev'} inputMode="url" autoComplete="off" />
          <button className="boton secundario" type="submit">Guardar</button>
        </form>
        <div className="fila">
          <button type="button" className="boton secundario" onClick={async () => {
            const url = (ajustes.servidorPlacas || servidorConsultas()).replace(/\/+$/, '')
            if (!url) { setServidorOk('No hay servidor configurado.'); return }
            setServidorOk('Probando…')
            try {
              const r = await fetch(url + '/salud')
              setServidorOk(r.ok ? 'El servidor responde' : `El servidor respondió ${r.status}`)
            } catch { setServidorOk('No se pudo conectar con el servidor (revisa la dirección)') }
          }}>Probar servidor</button>
          {servidorOk && <span>{servidorOk}</span>}
        </div>
      </details>

      <Respaldo restaurado={restaurado} />

      <section className="tarjeta peligro">
        <h2>Datos de este dispositivo</h2>
        <p className="ayuda">Todo (perfil, ajustes e historial) se guarda solo en este navegador.</p>
        <button type="button" className="boton peligro" onClick={() => { if (confirm('¿Borrar perfil, ajustes e historial de este dispositivo?')) borrarTodo() }}>
          Borrar todos mis datos
        </button>
      </section>
    </div>
  )
}
