// Si la app se publicó de nuevo mientras esta página estaba abierta, un archivo que se carga recién al usarse (p. ej. el
// que arma el PDF) puede ya no existir: el error era «Failed to fetch dynamically imported module …/jspdf…js». En vez de
// mostrarlo, la página se recarga UNA vez con la versión nueva (los datos están guardados: no se pierde nada).
const MARCA = 'ap.recargada-por-version'

export function recargarSiFaltaUnArchivo() {
  try {
    window.addEventListener('vite:preloadError', (e) => {
      if (sessionStorage.getItem(MARCA) === location.pathname) return // ya se recargó: que el error se vea
      sessionStorage.setItem(MARCA, location.pathname)
      e.preventDefault()
      // Si está escribiendo, no se recarga en su cara: se espera a que salga del campo (lo escrito se guarda al salir)
      const campo = document.activeElement
      if (campo instanceof HTMLInputElement || campo instanceof HTMLTextAreaElement || (campo as HTMLElement | null)?.isContentEditable) {
        campo!.addEventListener('blur', () => window.setTimeout(() => location.reload(), 300), { once: true })
      } else location.reload()
    })
    // Si la página funcionó un rato, una próxima publicación puede volver a recargarla
    window.setTimeout(() => { try { sessionStorage.removeItem(MARCA) } catch { /* sin almacenamiento */ } }, 60000)
  } catch { /* navegadores sin sessionStorage */ }
}
