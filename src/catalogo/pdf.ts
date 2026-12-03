// PDF idéntico a la vista previa: cada hoja (un <section> A4 de 794 × 1123 px) se dibuja tal cual se ve y se pone
// en una página A4. Los enlaces marcados con data-enlace (WhatsApp, SRI) siguen siendo tocables dentro del PDF.
export const HOJA = { ancho: 794, alto: 1123 } // A4 a 96 ppp
const MM = { ancho: 210, alto: 297 }
// Si una foto no carga (servidor apagado, archivo borrado), se dibuja un recuadro gris en vez de fallar todo el PDF
const SIN_FOTO = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="3"><rect width="4" height="3" fill="#e3e8f2"/></svg>')

/** Fotos de la hoja que NO cargaron (servidor reiniciándose, sin señal, archivo borrado): espera hasta 15 s a las que siguen
 * cargando. El PDF se genera igual (con un recuadro gris), pero quien lo pide se entera y puede volver a generarlo. */
async function fotosQueNoCargan(hoja: HTMLElement): Promise<number> {
  const listas = await Promise.all([...hoja.querySelectorAll('img')].map((img) => (img.complete && img.naturalWidth > 0
    ? true
    : Promise.race([img.decode().then(() => true, () => false), new Promise<boolean>((ok) => setTimeout(() => ok(img.naturalWidth > 0), 15000))]))))
  return listas.filter((x) => !x).length
}

export async function generarPdf(hojas: HTMLElement[], titulo: string, avance?: (hecho: number, total: number) => void): Promise<{ pdf: Blob; sinCargar: number }> {
  const [{ jsPDF }, { toJpeg, getFontEmbedCSS }] = await Promise.all([import('jspdf'), import('html-to-image')])
  await document.fonts.ready
  // Las fuentes se incrustan una sola vez para todas las hojas
  const fontEmbedCSS = await getFontEmbedCSS(hojas[0]).catch(() => '')
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true })
  pdf.setProperties({ title: titulo.normalize('NFD').replace(/\p{M}/gu, ''), creator: 'AutoPublicador' }) // los metadatos del PDF no admiten tildes
  let sinCargar = 0
  for (const [i, hoja] of hojas.entries()) {
    avance?.(i, hojas.length)
    sinCargar += await fotosQueNoCargan(hoja)
    const imagen = await toJpeg(hoja, {
      quality: 0.9, pixelRatio: 2, backgroundColor: '#ffffff', fontEmbedCSS, cacheBust: false, imagePlaceholder: SIN_FOTO,
      width: HOJA.ancho, height: HOJA.alto, style: { transform: 'none', margin: '0', boxShadow: 'none' },
    })
    if (i) pdf.addPage('a4', 'portrait')
    pdf.addImage(imagen, 'JPEG', 0, 0, MM.ancho, MM.alto, undefined, 'FAST')
    const caja = hoja.getBoundingClientRect()
    const escala = caja.width / HOJA.ancho // la vista previa puede estar reducida en el celular
    hoja.querySelectorAll<HTMLElement>('[data-enlace]').forEach((e) => {
      const r = e.getBoundingClientRect()
      const x = ((r.left - caja.left) / escala) * (MM.ancho / HOJA.ancho), y = ((r.top - caja.top) / escala) * (MM.alto / HOJA.alto)
      pdf.link(x, y, (r.width / escala) * (MM.ancho / HOJA.ancho), (r.height / escala) * (MM.alto / HOJA.alto), { url: e.dataset.enlace! })
    })
  }
  avance?.(hojas.length, hojas.length)
  return { pdf: pdf.output('blob'), sinCargar }
}

interface PuenteApk { compartirArchivo?: (base64: string, nombre: string, tipo: string) => void }

const enBase64 = (b: Blob) => new Promise<string>((ok, mal) => {
  const r = new FileReader()
  r.onload = () => ok(String(r.result).split(',')[1] ?? '')
  r.onerror = () => mal(r.error)
  r.readAsDataURL(b)
})

/**
 * Entrega un archivo (el PDF del catálogo, el Excel de los datos…): en la app instalada (APK) lo comparte con el menú de
 * Android; en el celular con el menú de compartir (WhatsApp, Drive…); si no se puede, lo descarga.
 */
export async function entregarArchivo(blob: Blob, nombre: string, compartir: boolean, tipo = 'application/pdf'): Promise<'app' | 'compartido' | 'descargado' | 'cancelado'> {
  const apk = (window as unknown as { __generadorApk?: PuenteApk }).__generadorApk
  if (apk && typeof apk.compartirArchivo === 'function') {
    apk.compartirArchivo(await enBase64(blob), nombre, tipo)
    return 'app'
  }
  const archivo = new File([blob], nombre, { type: tipo })
  if (compartir && navigator.canShare?.({ files: [archivo] })) {
    try { await navigator.share({ files: [archivo], title: nombre.replace(/\.[a-z]+$/i, '') }); return 'compartido' } catch (e) {
      if ((e as Error).name === 'AbortError') return 'cancelado'
    }
  }
  const url = URL.createObjectURL(blob)
  const a = Object.assign(document.createElement('a'), { href: url, download: nombre })
  document.body.appendChild(a); a.click(); a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
  return 'descargado'
}

/** ¿Hay forma de entregar el archivo en este entorno? (la app instalada antigua no puede descargar ni compartir) */
export function puedeEntregar(): 'app' | 'web' | 'app-antigua' {
  const apk = (window as unknown as { __generadorApk?: PuenteApk }).__generadorApk
  if (apk) return typeof apk.compartirArchivo === 'function' ? 'app' : 'app-antigua'
  return 'web'
}
