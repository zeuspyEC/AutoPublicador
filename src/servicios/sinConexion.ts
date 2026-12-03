// Registra el trabajador que guarda la app en el teléfono (public/sw.js) para poder abrirla sin señal. Solo donde el
// navegador lo permite (https o este mismo equipo); en la dirección http de Tailscale no hace falta (es la red de casa).
export function registrarTrabajoSinConexion() {
  try {
    // Que el navegador no borre los datos de la app cuando le falte espacio (catálogo, cola sin conexión, fotos por subir)
    void navigator.storage?.persist?.().catch(() => false)
    if (!('serviceWorker' in navigator) || !window.isSecureContext) return
    const base = location.pathname.match(/^.*?\/AutoPublicador\//)?.[0]
    if (!base) return
    window.addEventListener('load', () => {
      void navigator.serviceWorker.register(`${base}sw.js?v=${encodeURIComponent(__VERSION__)}`, { scope: base }).catch(() => { /* sin almacenamiento */ })
    })
  } catch { /* navegadores sin soporte */ }
}
