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

// Peso: el texto en JPEG necesita calidad y resolución altas para verse nítido, pero las fotos no (a 1,5× y 0,75 no se
// distingue del original y pesan la mitad). Por eso cada hoja se dibuja UNA vez y se guarda en dos capas: el fondo
// (texto, colores, logos) en alta calidad, con el hueco de las fotos en blanco, y cada foto encima, recortada de ese
// mismo dibujo (con sus esquinas y etiquetas), más liviana. Medido con el catálogo real (24 vehículos, 50 hojas):
// 35 MB → ~16 MB sin diferencia visible.
export const CALIDAD = { escala: 2, fondo: 0.8, foto: 0.75, escalaFoto: 0.75 }
const MARGEN_FOTO = 8 // px del dibujo: el hueco en blanco queda 8 px por dentro de la foto (un bloque JPEG), sin halos

/** Recuadros (en px de la hoja, 794 × 1123) de las fotos de los vehículos: la foto principal y las de la galería. */
function recuadrosDeFotos(hoja: HTMLElement): { x: number; y: number; w: number; h: number }[] {
  const caja = hoja.getBoundingClientRect()
  const escala = caja.width / HOJA.ancho
  return [...hoja.querySelectorAll<HTMLElement>('.h-foto:not(.sin-foto), .h-fotos figure')].map((el) => {
    const r = el.getBoundingClientRect()
    return { x: (r.left - caja.left) / escala, y: (r.top - caja.top) / escala, w: r.width / escala, h: r.height / escala }
  }).filter((r) => r.w > 20 && r.h > 20)
}

/** Una hoja ya dibujada, lista para ir al PDF (medidas en mm de la página A4). */
interface HojaDibujada {
  fondo: string // JPEG del texto, colores y logos (con el hueco de las fotos en blanco)
  fotos: { url: string; x: number; y: number; w: number; h: number }[]
  enlaces: { url: string; x: number; y: number; w: number; h: number }[]
}

// Rapidez: dibujar una hoja tarda (en el celular, segundos por hoja), armar el PDF con hojas ya dibujadas no. Por eso cada
// hoja se dibuja apenas aparece en la vista previa (en segundo plano, de una en una) y se guarda en la memoria de esta
// pestaña con una huella de su contenido exacto (su HTML: textos, precios, fotos, cliente, número de hoja). Si algo cambia
// (el nombre del cliente, un precio, el sector), cambia la huella SOLO de las hojas afectadas y solo esas se vuelven a
// dibujar; lo que se comparte es siempre lo que se ve. Al tocar «Compartir» solo se dibujan las que falten.
const listas = new Map<string, HojaDibujada>()
const MAX_LISTAS = 160 // ~3 catálogos completos; las más antiguas se olvidan primero
let cola: Promise<unknown> = Promise.resolve() // se dibuja de una hoja a la vez (en segundo plano y al compartir)
let fuentesIncrustadas: Promise<string> | null = null

/** Huella del contenido de la hoja (cyrb53 sobre su HTML): la misma huella = el mismo dibujo. */
function huella(hoja: HTMLElement): string {
  const t = hoja.outerHTML
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return `${t.length}:${(h2 >>> 0).toString(36)}${(h1 >>> 0).toString(36)}`
}

/** ¿Esta hoja ya está dibujada tal como se ve ahora? */
export const hojaLista = (hoja: HTMLElement) => listas.has(huella(hoja))

function enCola<T>(f: () => Promise<T>): Promise<T> {
  const p = cola.then(f, f)
  cola = p.catch(() => undefined)
  return p
}

/** Dibuja la hoja (o la toma de la memoria si no cambió). Las que tienen fotos sin cargar no se guardan: se reintentan. */
function dibujarHoja(hoja: HTMLElement): Promise<{ d: HojaDibujada; sinCargar: number }> {
  return enCola(async () => {
    const firma = huella(hoja) // al momento de dibujar: si cambió mientras esperaba en la cola, vale lo nuevo
    const ya = listas.get(firma)
    if (ya) { listas.delete(firma); listas.set(firma, ya); return { d: ya, sinCargar: 0 } } // la más usada queda al final
    const { toCanvas, getFontEmbedCSS } = await import('html-to-image')
    await document.fonts.ready
    fuentesIncrustadas ??= getFontEmbedCSS(hoja).catch(() => '') // las fuentes se incrustan una sola vez
    const fontEmbedCSS = await fuentesIncrustadas
    const sinCargar = await fotosQueNoCargan(hoja)
    const R = CALIDAD.escala
    const aMm = MM.ancho / (HOJA.ancho * R) // px del dibujo → mm
    const dibujo = await toCanvas(hoja, {
      pixelRatio: R, backgroundColor: '#ffffff', fontEmbedCSS, cacheBust: false, imagePlaceholder: SIN_FOTO,
      width: HOJA.ancho, height: HOJA.alto, style: { transform: 'none', margin: '0', boxShadow: 'none' },
    })
    const recuadros = recuadrosDeFotos(hoja).map((r) => ({ x: Math.round(r.x * R), y: Math.round(r.y * R), w: Math.round(r.w * R), h: Math.round(r.h * R) }))
    const fondo = document.createElement('canvas')
    fondo.width = dibujo.width; fondo.height = dibujo.height
    const g = fondo.getContext('2d')!
    g.drawImage(dibujo, 0, 0)
    g.fillStyle = '#ffffff'
    for (const f of recuadros) g.fillRect(f.x + MARGEN_FOTO, f.y + MARGEN_FOTO, f.w - 2 * MARGEN_FOTO, f.h - 2 * MARGEN_FOTO)
    const fotos = recuadros.map((f) => {
      const c = document.createElement('canvas')
      c.width = Math.max(1, Math.round(f.w * CALIDAD.escalaFoto)); c.height = Math.max(1, Math.round(f.h * CALIDAD.escalaFoto))
      const cg = c.getContext('2d')!
      cg.imageSmoothingQuality = 'high'
      cg.drawImage(dibujo, f.x, f.y, f.w, f.h, 0, 0, c.width, c.height)
      return { url: c.toDataURL('image/jpeg', CALIDAD.foto), x: f.x * aMm, y: f.y * aMm, w: f.w * aMm, h: f.h * aMm }
    })
    const caja = hoja.getBoundingClientRect()
    const escala = caja.width / HOJA.ancho // la vista previa puede estar reducida en el celular
    const enlaces = [...hoja.querySelectorAll<HTMLElement>('[data-enlace]')].map((e) => {
      const r = e.getBoundingClientRect()
      return {
        url: e.dataset.enlace!, x: ((r.left - caja.left) / escala) * (MM.ancho / HOJA.ancho), y: ((r.top - caja.top) / escala) * (MM.alto / HOJA.alto),
        w: (r.width / escala) * (MM.ancho / HOJA.ancho), h: (r.height / escala) * (MM.alto / HOJA.alto),
      }
    })
    const d: HojaDibujada = { fondo: fondo.toDataURL('image/jpeg', CALIDAD.fondo), fotos, enlaces }
    if (!sinCargar && firma === huella(hoja)) {
      listas.set(firma, d)
      while (listas.size > MAX_LISTAS) listas.delete(listas.keys().next().value!)
    }
    return { d, sinCargar }
  })
}

const respiro = () => new Promise<void>((ok) => {
  const w = window as unknown as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => void }
  if (w.requestIdleCallback) w.requestIdleCallback(() => ok(), { timeout: 600 }); else setTimeout(ok, 60)
})

/**
 * Dibuja por adelantado, en segundo plano, las hojas que aún no están listas (de una en una, dejando respirar a la
 * pantalla entre hoja y hoja). Se detiene en cuanto `sigue()` dice que no (cambió algo o se está compartiendo).
 */
export async function prepararHojas(hojas: HTMLElement[], sigue: () => boolean, avance?: () => void): Promise<void> {
  for (const hoja of hojas) {
    await respiro()
    if (!sigue()) return
    if (!hoja.isConnected || hojaLista(hoja)) continue
    await dibujarHoja(hoja).catch(() => undefined) // si una falla, se reintenta al compartir
    avance?.()
  }
}

export async function generarPdf(hojas: HTMLElement[], titulo: string, avance?: (hecho: number, total: number) => void): Promise<{ pdf: Blob; sinCargar: number }> {
  const { jsPDF } = await import('jspdf')
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true })
  pdf.setProperties({ title: titulo.normalize('NFD').replace(/\p{M}/gu, ''), creator: 'AutoPublicador' }) // los metadatos del PDF no admiten tildes
  let sinCargar = 0
  for (const [i, hoja] of hojas.entries()) {
    avance?.(i, hojas.length)
    const r = await dibujarHoja(hoja) // las ya dibujadas salen de la memoria al instante
    sinCargar += r.sinCargar
    if (i) pdf.addPage('a4', 'portrait')
    pdf.addImage(r.d.fondo, 'JPEG', 0, 0, MM.ancho, MM.alto, undefined, 'FAST')
    for (const f of r.d.fotos) pdf.addImage(f.url, 'JPEG', f.x, f.y, f.w, f.h, undefined, 'FAST')
    for (const e of r.d.enlaces) pdf.link(e.x, e.y, e.w, e.h, { url: e.url })
  }
  avance?.(hojas.length, hojas.length)
  return { pdf: pdf.output('blob'), sinCargar }
}

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic']

/** ¿Escribieron «catálogo completo», «general», «todos»… en vez del nombre de un cliente? Entonces es el catálogo general. */
export const esCatalogoGeneral = (para: string) =>
  /^(el\s+)?(cat[aá]logo\s*)?(completo|general|total|todos|todo|clientes)?$/i.test(para.normalize('NFC').trim().replace(/[.!]+$/, ''))

/**
 * Nombre del PDF tal como lo ve el cliente en WhatsApp: «Catalogo para Juan Perez - Tu Primer Carro - 4 dic 2026.pdf»
 * (o «Catalogo general - Tu Primer Carro - 4 dic 2026.pdf»). SIN tildes ni eñes: WhatsApp y Android las cambian por «_»
 * («Cat_logo para…»); dentro del PDF sí van con tilde. Se quitan los caracteres que Android o Windows no admiten.
 */
export function nombrePdf(negocio: string, para: string, fecha = new Date()): string {
  const limpio = (t: string) => t.normalize('NFD').replace(/\p{M}/gu, '').replace(/[^\x20-\x7e]+/g, ' ')
    .replace(/[\/:*?"<>|#%{}]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).trim()
  const n = limpio(negocio) || 'Catalogo', p = esCatalogoGeneral(para) ? '' : limpio(para)
  const dia = `${fecha.getDate()} ${MESES[fecha.getMonth()]} ${fecha.getFullYear()}`
  return `${p ? `Catalogo para ${p}` : 'Catalogo general'} - ${n} - ${dia}.pdf`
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
