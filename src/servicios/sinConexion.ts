/** Fotos del servidor (dirección e identificador) que tiene el catálogo: el trabajador borra las copias de las que ya no están. */
export function fotosVigentes(urls: string[]): { origen: string; ids: string[] } | null {
  const partes = urls.map((u) => u.match(/^(https?:\/\/[^/]+)\/fotos\/[A-Z0-9]{4,10}\/([0-9a-f]{32})\.jpg/i)).filter((m) => m !== null)
  if (!partes.length) return null // sin fotos (o sin servidor) no se borra nada: podría ser una lectura incompleta
  return { origen: partes[0][1], ids: partes.filter((m) => m[1] === partes[0][1]).map((m) => m[2]) }
}
export function avisarFotosVigentes(urls: string[]) {
  const v = fotosVigentes(urls)
  if (v) navigator.serviceWorker?.controller?.postMessage({ tipo: 'fotos-vigentes', ...v })
}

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
