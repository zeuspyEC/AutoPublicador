import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { configurarDesdeEnlace } from '../servicios/servidorPropio'
import '../fuentes'
import '../index.css'
import './placas.css'
import { ConsultaPlacas } from './ConsultaPlacas'

// Enlace del servidor propio con «#clave=…»: conecta esta página a ese servidor antes de dibujarla
configurarDesdeEnlace()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ConsultaPlacas />
  </StrictMode>,
)
