import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { configurarDesdeEnlace } from '../servicios/servidorPropio'
import { registrarTrabajoSinConexion } from '../servicios/sinConexion'
import { recargarSiFaltaUnArchivo } from '../servicios/recargarSiFalta'
import { iniciarUso } from '../servicios/uso'
import { SinPantallaBlanca } from '../componentes/SinPantallaBlanca'
import '../fuentes'
import '../index.css'
import './placas.css'
import { ConsultaPlacas } from './ConsultaPlacas'

// Enlace del servidor propio con «#clave=…»: conecta esta página a ese servidor antes de dibujarla
configurarDesdeEnlace()
// La app queda guardada en el teléfono para abrirla sin señal (los datos van en su copia y su cola)
recargarSiFaltaUnArchivo()
registrarTrabajoSinConexion()
// Bitácora de uso para la auditoría y los indicadores (llega al servidor del negocio cuando hay uno)
iniciarUso('placas')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SinPantallaBlanca app="placas"><ConsultaPlacas /></SinPantallaBlanca>
  </StrictMode>,
)
