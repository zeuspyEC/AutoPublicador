// Trabajador que comprime en JPEG las hojas del PDF en OTRO núcleo del procesador: mientras comprime una hoja, la página ya
// dibuja la siguiente. Hace lo mismo que se hacía en la página (mismo codificador del navegador, mismas calidades): recorta
// cada foto a 1,5× y pinta el hueco de las fotos en blanco antes de comprimir el fondo.
interface Pedido {
  id: number
  dibujo: ImageBitmap
  recuadros: { x: number; y: number; w: number; h: number }[]
  margen: number
  calidad: { fondo: number; foto: number; escalaFoto: number }
}

const bytes = async (c: OffscreenCanvas, calidad: number) => new Uint8Array(await (await c.convertToBlob({ type: 'image/jpeg', quality: calidad })).arrayBuffer())

self.onmessage = async (e: MessageEvent<Pedido>) => {
  const { id, dibujo, recuadros, margen, calidad } = e.data
  try {
    const fotos: Uint8Array[] = []
    for (const f of recuadros) {
      const c = new OffscreenCanvas(Math.max(1, Math.round(f.w * calidad.escalaFoto)), Math.max(1, Math.round(f.h * calidad.escalaFoto)))
      const g = c.getContext('2d')!
      g.imageSmoothingQuality = 'high'
      g.drawImage(dibujo, f.x, f.y, f.w, f.h, 0, 0, c.width, c.height)
      fotos.push(await bytes(c, calidad.foto))
    }
    const fondo = new OffscreenCanvas(dibujo.width, dibujo.height)
    const g = fondo.getContext('2d')!
    g.drawImage(dibujo, 0, 0)
    dibujo.close()
    g.fillStyle = '#ffffff'
    for (const f of recuadros) g.fillRect(f.x + margen, f.y + margen, f.w - 2 * margen, f.h - 2 * margen)
    const datos = await bytes(fondo, calidad.fondo)
    ;(self as unknown as Worker).postMessage({ id, fondo: datos, fotos }, [datos.buffer, ...fotos.map((f) => f.buffer)])
  } catch (err) {
    ;(self as unknown as Worker).postMessage({ id, error: String(err) })
  } finally {
    try { dibujo.close() } catch { /* ya se cerró */ }
  }
}
