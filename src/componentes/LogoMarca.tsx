import { LOGO } from '../catalogo/marca'

/** Logo de Tu Primer Carro sobre el panel amarillo inclinado de las cabeceras (el mismo de las fichas del PDF). */
export function LogoMarca() {
  return (
    <span className="logo-marca">
      <img src={LOGO} alt="Tu Primer Carro" width={104} height={40} />
    </span>
  )
}
