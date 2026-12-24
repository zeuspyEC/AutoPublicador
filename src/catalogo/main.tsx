import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { configurarDesdeEnlace } from '../servicios/servidorPropio'
import { registrarTrabajoSinConexion } from '../servicios/sinConexion'
import { recargarSiFaltaUnArchivo } from '../servicios/recargarSiFalta'
import { iniciarUso } from '../servicios/uso'
import { SinPantallaBlanca } from '../componentes/SinPantallaBlanca'
// Fuentes de las hojas del PDF y de toda la app (incluidas: se ven igual sin internet y se incrustan en el PDF)
import '../fuentes'
import '../index.css'
import './catalogo.css'
import { Catalogo } from './Catalogo'
import { ParaOrbita, tomarTurno } from './ParaOrbita'

// «?orbita=1»: se abre oculta para armar y subir el catálogo y las fichas en PDF para Órbita (ParaOrbita.tsx): la abre el
// servidor del negocio o, si él no puede, la app. Solo eso: sin pantalla, sin bitácora de uso y sin tocar lo guardado para
// trabajar sin conexión.
const paraOrbita = new URLSearchParams(location.search).has('orbita')
// Enlace del servidor propio con «#clave=…»: conecta esta página a ese servidor antes de dibujarla
configurarDesdeEnlace()
if (!paraOrbita) {
  // La app queda guardada en el teléfono para abrirla sin señal (los datos van en su copia y su cola)
  recargarSiFaltaUnArchivo()
  registrarTrabajoSinConexion()
  // Bitácora de uso para la auditoría y los indicadores (llega al servidor del negocio cuando hay uno)
  iniciarUso('catalogo')
}

const raiz = createRoot(document.getElementById('root')!)
// Sin StrictMode: la vuelta del servidor es una sola, y en desarrollo React la empezaría dos veces. Un turno que no vale no hace nada
if (paraOrbita) void tomarTurno().then((turno) => raiz.render(<SinPantallaBlanca app="catalogo"><ParaOrbita turno={turno} /></SinPantallaBlanca>), () => undefined)
else raiz.render(<StrictMode><SinPantallaBlanca app="catalogo"><Catalogo /></SinPantallaBlanca></StrictMode>)
