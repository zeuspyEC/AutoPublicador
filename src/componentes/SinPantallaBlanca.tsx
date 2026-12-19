// Última red de seguridad: un error no previsto al dibujar dejaba la página en blanco, sin explicación ni salida (RC-34).
import { Component, type ReactNode } from 'react'
import { anotarError, type AppUso } from '../servicios/uso'

export class SinPantallaBlanca extends Component<{ app: AppUso; children: ReactNode }, { fallo: boolean }> {
  state = { fallo: false }
  static getDerivedStateFromError() { return { fallo: true } }
  componentDidCatch(e: unknown) { anotarError(this.props.app, 'pantalla', e instanceof Error ? e.message : String(e)) }
  render() {
    if (!this.state.fallo) return this.props.children
    return (
      <main className="tarjeta" role="alert">
        <h1>Algo falló al mostrar la página</h1>
        <p>Lo que tenías guardado en este teléfono sigue aquí, también los cambios por subir. No borres los datos de la app.</p>
        <button className="btn primario" onClick={() => location.reload()}>Volver a abrir</button>
      </main>
    )
  }
}
