import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { configurarDesdeEnlace } from '../servicios/servidorPropio'
// Fuentes de las hojas del PDF (incluidas en la app: se ven igual sin internet y se incrustan en el PDF)
import '@fontsource/barlow/latin-400.css'
import '@fontsource/barlow/latin-600.css'
import '@fontsource/barlow/latin-700.css'
import '@fontsource/barlow/latin-800.css'
import '@fontsource/barlow-condensed/latin-700.css'
import '@fontsource/barlow-condensed/latin-800-italic.css'
import '../index.css'
import './catalogo.css'
import { Catalogo } from './Catalogo'

// Enlace del servidor propio con «#clave=…»: conecta esta página a ese servidor antes de dibujarla
configurarDesdeEnlace()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Catalogo />
  </StrictMode>,
)
