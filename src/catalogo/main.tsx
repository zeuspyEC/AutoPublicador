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

// Enlace del servidor propio con «#clave=…»: conecta esta página a ese servidor antes de dibujarla
configurarDesdeEnlace()
// La app queda guardada en el teléfono para abrirla sin señal (los datos van en su copia y su cola)
recargarSiFaltaUnArchivo()
registrarTrabajoSinConexion()
// Bitácora de uso para la auditoría y los indicadores (llega al servidor del negocio cuando hay uno)
iniciarUso('catalogo')

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SinPantallaBlanca app="catalogo"><Catalogo /></SinPantallaBlanca>
  </StrictMode>,
)
