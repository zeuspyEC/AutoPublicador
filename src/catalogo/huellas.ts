// Huellas para no duplicar nada al pasar vehículos y fotos entre los teléfonos y el servidor del negocio.
//  · sha256: el contenido exacto (dos archivos iguales byte a byte).
//  · huella visual (dHash de 64 bits): la MISMA foto guardada con otro tamaño o compresión da una huella casi igual
//    (0–3 bits de diferencia); fotos distintas del mismo carro difieren mucho más. Se calcula en el propio teléfono.

/** Bits de diferencia (de 64) hasta los que dos fotos se consideran la misma imagen. Igual que en el servidor. */
export const UMBRAL_PARECIDA = 4

/** sha256 en hexadecimal; null si el navegador no lo permite (páginas http sin cifrar). */
export async function sha256Hex(b: Blob): Promise<string | null> {
  try {
    if (!globalThis.crypto?.subtle) return null
    const h = await crypto.subtle.digest('SHA-256', await b.arrayBuffer())
    return [...new Uint8Array(h)].map((x) => x.toString(16).padStart(2, '0')).join('')
  } catch { return null }
}

/**
 * Huella visual (dHash por bloques): la imagen se reduce en dos pasos a 90×80 y se promedia en 9×8 bloques de grises;
 * cada bit dice si un bloque es más claro que el de su derecha. Medido con 125 fotos reales de carros (736 pares de
 * fotos distintas del MISMO carro): la misma foto recomprimida o con otro tamaño da 0–2 bits de diferencia y fotos
 * distintas, 13 o más. Por eso el umbral de 4 no confunde fotos distintas.
 */
export async function huellaImagen(b: Blob): Promise<string | null> {
  try {
    const img = await createImageBitmap(b)
    const paso = (w: number, h: number, origen: CanvasImageSource) => {
      const c = document.createElement('canvas'); c.width = w; c.height = h
      const ctx = c.getContext('2d', { willReadFrequently: true })!
      ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(origen, 0, 0, w, h)
      return { c, ctx }
    }
    const { ctx } = paso(90, 80, paso(360, 320, img).c) // en dos pasos: sin el «aliasing» de reducir de golpe
    img.close()
    const d = ctx.getImageData(0, 0, 90, 80).data
    const celdas = new Float64Array(72) // 8 filas × 9 columnas de bloques de 10×10
    for (let y = 0; y < 80; y++) for (let x = 0; x < 90; x++) {
      const i = (y * 90 + x) * 4
      celdas[Math.floor(y / 10) * 9 + Math.floor(x / 10)] += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]
    }
    let bits = ''
    for (let f = 0; f < 8; f++) for (let x = 0; x < 8; x++) bits += celdas[f * 9 + x] > celdas[f * 9 + x + 1] ? '1' : '0'
    return BigInt('0b' + bits).toString(16).padStart(16, '0')
  } catch { return null }
}

export function distanciaHuellas(a: string, b: string): number {
  try {
    let x = BigInt('0x' + a) ^ BigInt('0x' + b), n = 0
    while (x) { n += Number(x & 1n); x >>= 1n }
    return n
  } catch { return 64 }
}

/** Placas antiguas de 3 letras y 3 números también se escriben con 0 (PRB123 = PRB0123 en el SRI). Solo para
 *  DETECTAR posibles duplicados: nunca se unen solas. */
export const placaCanonica = (p: string) => (/^[A-Z]{3}\d{3}$/.test(p) ? `${p.slice(0, 3)}0${p.slice(3)}` : p)
