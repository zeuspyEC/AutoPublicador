import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { defineConfig, type Plugin } from 'vite'

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8'))

// Lista de TODOS los archivos de esta versión (también los que se cargan recién al usarse, como el que arma el PDF): el
// trabajador sin conexión (public/sw.js) los guarda todos. Sin ella, una página abierta antes de publicar pedía un archivo
// que ya no existía («Failed to fetch dynamically imported module …/jspdf…js», 2026-12-05).
const listaDeArchivos = (): Plugin => ({
  name: 'lista-de-archivos',
  apply: 'build',
  generateBundle(_, bundle) {
    const archivos = Object.keys(bundle).filter((n) => n.startsWith('assets/')).sort()
    this.emitFile({ type: 'asset', fileName: 'archivos-app.json', source: JSON.stringify(archivos) })
  },
})

// GitHub Pages sirve el sitio en https://zeuspyec.github.io/AutoPublicador/
export default defineConfig({
  base: '/AutoPublicador/',
  plugins: [react(), listaDeArchivos()],
  define: { __VERSION__: JSON.stringify(version) },
  // Tres páginas: la app (/), la consulta de placas (/placas/) y el catálogo para clientes (/catalogo/)
  build: {
    rollupOptions: {
      input: {
        app: fileURLToPath(new URL('./index.html', import.meta.url)),
        placas: fileURLToPath(new URL('./placas/index.html', import.meta.url)),
        catalogo: fileURLToPath(new URL('./catalogo/index.html', import.meta.url)),
      },
    },
  },
})
