// PDF idéntico a la vista previa: cada hoja (un <section> A4 de 794 × 1123 px) se dibuja tal cual se ve y se pone
// en una página A4. Los enlaces marcados con data-enlace (WhatsApp, SRI) siguen siendo tocables dentro del PDF.
import { sinDireccionesTemporales } from './objetos'

export const HOJA = { ancho: 794, alto: 1123 } // A4 a 96 ppp
const MM = { ancho: 210, alto: 297 }
// Si una foto no carga (servidor apagado, archivo borrado), se dibuja un recuadro gris en vez de fallar todo el PDF
const SIN_FOTO = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="4" height="3"><rect width="4" height="3" fill="#e3e8f2"/></svg>')

/** Fotos de la hoja que NO cargaron (servidor reiniciándose, sin señal, archivo borrado): espera hasta 15 s a las que siguen
 * cargando. El PDF se genera igual (con un recuadro gris), pero quien lo pide se entera y puede volver a generarlo. */
async function fotosQueNoCargan(hoja: HTMLElement): Promise<number> {
  // Fotos que todavía esperan su turno o un reintento (FotoServidor: data-espera): se esperan hasta 20 s. Antes una <img>
  // sin src contaba como «no cargó» al instante y la hoja salía con recuadros grises aunque la foto llegaba enseguida.
  for (let t = 0; t < 80 && hoja.querySelector('img[data-espera]'); t++) await new Promise((ok) => setTimeout(ok, 250))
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

/** ¿La hoja está en la página y tiene tamaño? Fuera de la página getBoundingClientRect da todo 0. */
const enPantalla = (hoja: HTMLElement) => hoja.isConnected && hoja.getBoundingClientRect().width > 0

/** La hoja dejó de estar en la pantalla mientras se dibujaba (la lista se actualizó): basta con volver a intentarlo. */
export class HojaFuera extends Error {
  constructor() { super('La vista previa cambió mientras se preparaba el PDF (llegó una actualización del catálogo). Vuelve a tocar el botón.') }
}

/** Una hoja ya dibujada, lista para ir al PDF (JPEG en binario; medidas en mm de la página A4). */
interface HojaDibujada {
  fondo: Uint8Array // texto, colores y logos (con el hueco de las fotos en blanco)
  fotos: { datos: Uint8Array; x: number; y: number; w: number; h: number }[]
  enlaces: { url: string; x: number; y: number; w: number; h: number }[]
}

// Rapidez: dibujar una hoja tarda (en el celular, segundos por hoja), armar el PDF con hojas ya dibujadas no. Por eso cada
// hoja se dibuja apenas aparece en la vista previa (en segundo plano, de una en una) y se guarda con una huella de su
// contenido exacto (su HTML: textos, precios, fotos, cliente, número de hoja, fecha). Si algo cambia (el nombre del
// cliente, un precio, el sector), cambia la huella SOLO de las hojas afectadas y solo esas se vuelven a dibujar; lo que se
// comparte es siempre lo que se ve. Se guardan en memoria y también en el navegador (IndexedDB): al volver a abrir la
// app el mismo día, las hojas que no cambiaron ya están listas. Al tocar «Compartir» solo se dibujan las que falten.
const listas = new Map<string, HojaDibujada>()
const MAX_MEMORIA = 160 // ~3 catálogos completos; las más antiguas se olvidan primero
const MAX_DISCO = 200
let cola: Promise<unknown> = Promise.resolve() // se dibuja de una hoja a la vez (en segundo plano y al compartir)
let fuentesIncrustadas: Promise<string> | null = null

/** Huella del contenido de la hoja (cyrb53 sobre su HTML): la misma huella = el mismo dibujo. */
const huella = (hoja: HTMLElement) => huellaTexto(sinDireccionesTemporales(hoja.outerHTML))
/** cyrb53 de un texto, con la versión de la app: un cambio solo de estilos o de dibujo no reusa dibujos viejos. */
export function huellaTexto(texto: string): string {
  const t = __VERSION__ + texto
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return `${t.length}:${(h2 >>> 0).toString(36)}${(h1 >>> 0).toString(36)}`
}

function recordar(firma: string, d: HojaDibujada) {
  listas.delete(firma); listas.set(firma, d) // la más usada queda al final
  while (listas.size > MAX_MEMORIA) listas.delete(listas.keys().next().value!)
}

// ── Hojas guardadas en el navegador. Si IndexedDB no está (ventana privada, sin espacio), todo sigue igual en memoria ──
let base: Promise<IDBDatabase | null> | null = null
const abrir = () => (base ??= new Promise<IDBDatabase | null>((ok) => {
  try {
    const r = indexedDB.open('ap.pdf', 1)
    r.onupgradeneeded = () => r.result.createObjectStore('hojas', { keyPath: 'k' }).createIndex('usado', 'usado')
    r.onsuccess = () => ok(r.result)
    r.onerror = () => ok(null)
    r.onblocked = () => ok(null)
  } catch { ok(null) }
}))
async function enDisco<T>(modo: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest | void): Promise<T | undefined> {
  const db = await abrir()
  if (!db) return undefined
  return new Promise<T | undefined>((ok) => {
    try {
      const tx = db.transaction('hojas', modo)
      const r = f(tx.objectStore('hojas'))
      tx.oncomplete = () => ok(r ? (r.result as T) : undefined)
      tx.onerror = tx.onabort = () => ok(undefined)
    } catch { ok(undefined) }
  })
}
/**
 * ¿Todas las medidas de la hoja son números de verdad, dentro de la página? Una hoja medida cuando ya no estaba en la
 * pantalla (desmontada mientras esperaba su turno) daba 0 / 0 = NaN en sus enlaces, y jsPDF rechazaba TODO el PDF con
 * «Invalid argument passed to jsPDF.scale» (RC-23). Lo guardado antes de la corrección se descarta al leerlo.
 */
export function medidasValidas(d: Pick<HojaDibujada, 'fotos' | 'enlaces'>): boolean {
  const bien = (r: { x: number; y: number; w: number; h: number }) => [r.x, r.y, r.w, r.h].every(Number.isFinite) && r.w >= 0 && r.h >= 0
    && r.x > -1 && r.y > -1 && r.x + r.w < MM.ancho + 1 && r.y + r.h < MM.alto + 1
  return Array.isArray(d.fotos) && Array.isArray(d.enlaces) && d.fotos.every(bien) && d.enlaces.every(bien)
}

async function leerDeDisco(firma: string): Promise<HojaDibujada | undefined> {
  const r = await enDisco<{ k: string; d: HojaDibujada; usado: number }>('readonly', (s) => s.get(firma))
  if (!r) return undefined
  if (!r.d || !medidasValidas(r.d)) { void enDisco('readwrite', (s) => s.delete(firma)); return undefined } // dañada (RC-23): se vuelve a dibujar
  if (Date.now() - r.usado > 86400000) void enDisco('readwrite', (s) => s.put({ ...r, usado: Date.now() })) // como mucho una vez al día
  return r.d
}
async function guardarEnDisco(firma: string, d: unknown) {
  await enDisco('readwrite', (s) => s.put({ k: firma, d, usado: Date.now() }))
  const n = await enDisco<number>('readonly', (s) => s.count())
  if (n && n > MAX_DISCO) {
    await enDisco('readwrite', (s) => {
      let quitar = n - MAX_DISCO
      const c = s.index('usado').openCursor() // de la menos usada a la más usada
      c.onsuccess = () => { const cur = c.result; if (cur && quitar-- > 0) { cur.delete(); cur.continue() } }
    })
  }
}

/**
 * Otras imágenes armadas en el teléfono (las fotos con precio de la publicación general) en el mismo almacén que las hojas,
 * con el mismo límite y orden por uso. La clave lleva un prefijo propio: nunca coincide con la huella de una hoja.
 */
export async function leerImagenGuardada(clave: string): Promise<Blob | undefined> {
  const r = await enDisco<{ k: string; d: unknown; usado: number }>('readonly', (s) => s.get(`img:${clave}`))
  if (!(r?.d instanceof Blob)) return undefined
  if (Date.now() - r.usado > 86400000) void enDisco('readwrite', (s) => s.put({ ...r, usado: Date.now() }))
  return r.d
}
export const guardarImagen = (clave: string, b: Blob) => guardarEnDisco(`img:${clave}`, b)

/** ¿Esta hoja ya está dibujada tal como se ve ahora? (en memoria) */
export const hojaLista = (hoja: HTMLElement) => listas.has(huella(hoja))

/** Trae del navegador la hoja si se dibujó antes (otro día de uso, otra vez que se abrió la app). */
async function traerDeDisco(hoja: HTMLElement): Promise<boolean> {
  const firma = huella(hoja)
  if (listas.has(firma)) return true
  const d = await leerDeDisco(firma)
  if (d) recordar(firma, d)
  return !!d
}

function enCola<T>(f: () => Promise<T>): Promise<T> {
  const p = cola.then(f, f)
  cola = p.catch(() => undefined)
  return p
}

// Rapidez del dibujo: html-to-image copia en cada elemento TODOS sus estilos calculados (~360 por elemento) y leerlos es lo
// que más tarda (en el celular, 3–5 s por hoja). Aquí la hoja va al SVG tal cual, con sus clases y las reglas de estilo
// de la app (igual que la pinta el navegador en la vista previa), con las letras y las imágenes incrustadas una sola vez.
// Medido con el procesador 4 veces más lento: ~4 s → ~0,6 s por hoja. La única diferencia con lo anterior es el borde de
// algunas letras: html-to-image las achicaba 0,1 px y aquí salen del mismo tamaño que en pantalla. Si algo falla, se
// dibuja con html-to-image como antes.
let reglasApp: string | null = null
function estilosDeLaApp(): string {
  if (reglasApp !== null) return reglasApp
  let css = ''
  for (const hoja of [...document.styleSheets]) {
    try {
      // Sin @font-face (van incrustadas aparte) ni @import (dentro de una imagen no se puede descargar nada)
      for (const r of [...hoja.cssRules]) if (!(r instanceof CSSFontFaceRule) && !(r instanceof CSSImportRule)) css += r.cssText + '\n'
    } catch { /* hoja de otro dominio: no se puede leer */ }
  }
  return (reglasApp = css)
}

const comoDato = new Map<string, Promise<string>>() // dirección → data: (el logo se lee una vez, no en cada hoja)
function imagenComoDato(src: string, fallidas?: { n: number }): Promise<string> {
  let p = comoDato.get(src)
  if (!p) {
    p = fetch(src, { mode: 'cors', signal: AbortSignal.timeout(20000) }).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.blob() })
      .then((b) => new Promise<string>((ok, mal) => { const fr = new FileReader(); fr.onload = () => ok(String(fr.result)); fr.onerror = () => mal(fr.error); fr.readAsDataURL(b) }))
      .catch(() => { comoDato.delete(src); return SIN_FOTO })
    comoDato.set(src, p)
    while (comoDato.size > 120) comoDato.delete(comoDato.keys().next().value!)
  }
  // Un recuadro gris cuenta como foto que no cargó: esa hoja no se guarda y el aviso lo dice (antes se guardaba como buena)
  return p.then((d) => { if (d === SIN_FOTO && fallidas) fallidas.n++; return d })
}

// El CSS va dentro de un SVG (XML): un «<» o un «&» sueltos lo invalidan y el navegador no lo puede dibujar. El CSS
// PUBLICADO trae «@media (width <= 480px)» (así lo reescribe la compilación; en desarrollo no): sin CDATA el dibujo
// rápido fallaba SIEMPRE en producción y se usaba en silencio el lento (2026-12-05, medido con el catálogo real).
const enCdata = (css: string) => css.replace(/\]\]>/g, ']]]]><![CDATA[>')
const SIN_CAJA = 'display:block;margin:0;padding:0;border:0;border-radius:0;width:794px;height:1123px;transform:none;overflow:hidden;box-shadow:none;background:none;position:static;filter:none;clip-path:none;outline:0'
const atributo = (t: string) => t.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

// Fotos que se pintan ENCIMA del dibujo en vez de ir dentro del SVG. Meter 10 fotos como texto (base64) en el SVG y que
// el navegador lo decodifique costaba ~3,3 s por hoja de fotos en un celular (medido con CPU 4× lenta: SVG de 5,4 MB).
// Solo si el recuadro tiene SOLO la foto, sin bordes, con «object-fit: cover» centrado y la foto lo llena: entonces el
// resultado es el mismo (recorte «cover» y esquinas redondeadas del recuadro). Si no (p. ej. la foto principal de la
// ficha, que lleva encima «+12 fotos» o «Reservado»), va dentro del SVG como antes.
// `fuente`: la parte de la foto (en sus píxeles) que va en el recuadro: el recorte del encuadre (data-recorte, el vehículo
// centrado) o el «cover» centrado de siempre.
interface FotoEncima { img: HTMLImageElement; x: number; y: number; w: number; h: number; radios: { x: number; y: number }[]; fuente: { x: number; y: number; w: number; h: number } }
function fotoParaPintarEncima(img: HTMLImageElement, hoja: HTMLElement): FotoEncima | null {
  const caja = img.parentElement
  if (!caja || caja === hoja || caja.children.length !== 1 || !img.complete || !(img.naturalWidth > 0)) return null
  const ec = getComputedStyle(caja), ei = getComputedStyle(img)
  if (ei.visibility !== 'visible' || ei.opacity !== '1') return null
  if (['Top', 'Right', 'Bottom', 'Left'].some((l) => parseFloat(ec.getPropertyValue(`border-${l.toLowerCase()}-width`)) > 0)) return null
  const escala = hoja.getBoundingClientRect().width / HOJA.ancho
  const rh = hoja.getBoundingClientRect(), ri = img.getBoundingClientRect(), rc = caja.getBoundingClientRect()
  const nw = img.naturalWidth, nh = img.naturalHeight
  let fuente: FotoEncima['fuente']
  const recorte = img.dataset.recorte?.split(' ').map(Number)
  if (recorte) { // encuadre: el recuadro muestra esa parte de la foto (la <img> es más grande que el recuadro y se recorta)
    if (recorte.length !== 4 || !recorte.every(Number.isFinite)) return null
    fuente = { x: recorte[0] * nw, y: recorte[1] * nh, w: recorte[2] * nw, h: recorte[3] * nh }
  } else {
    if (ei.objectFit !== 'cover' || ei.objectPosition !== '50% 50%') return null
    if (Math.abs(ri.width - rc.width) > 0.5 || Math.abs(ri.height - rc.height) > 0.5) return null
    const escalaFoto = Math.max(rc.width / nw, rc.height / nh) // «cover»
    const sw = rc.width / escalaFoto, sh = rc.height / escalaFoto
    fuente = { x: (nw - sw) / 2, y: (nh - sh) / 2, w: sw, h: sh }
  }
  const radios = ['top-left', 'top-right', 'bottom-right', 'bottom-left'].map((e) => {
    const [x, y = x] = ec.getPropertyValue(`border-${e}-radius`).split(' ').map((v) => parseFloat(v) || 0)
    return { x, y }
  })
  return { img, x: (rc.left - rh.left) / escala, y: (rc.top - rh.top) / escala, w: rc.width / escala, h: rc.height / escala, radios, fuente }
}
// Recorte «cover» y reescalado al tamaño exacto del recuadro con createImageBitmap: Chrome decodifica y reescala FUERA del
// hilo principal (medido: hacerlo con drawImage en el lienzo costaba 14,5 s de hilo principal en 35 hojas con CPU 4×).
// La foto sale de la caché del navegador (ya se mostró en la vista previa).
// El recuadro ajustado a píxeles enteros como lo hace el navegador al pintar (cada borde al entero más cercano). Con la
// posición fraccionaria quedaba 1 px de diferencia en el borde, visible con zoom.
const ajustado = (f: FotoEncima, R: number) => {
  const x = Math.round(f.x * R), y = Math.round(f.y * R)
  return { x, y, w: Math.round((f.x + f.w) * R) - x, h: Math.round((f.y + f.h) * R) - y }
}
const cubrir = (f: FotoEncima, R: number) => { const a = ajustado(f, R); return { resizeWidth: a.w, resizeHeight: a.h } }
async function fotoRecortada(f: FotoEncima, R: number): Promise<ImageBitmap | null> {
  try {
    const { img, fuente: z } = f
    const fuente = await (await fetch(img.currentSrc || img.src, { mode: 'cors' })).blob()
    // Dentro de la foto: redondear x y w por separado podía pasarse 1 px y dejar una línea clara en el borde
    const nw = f.img.naturalWidth, nh = f.img.naturalHeight
    const sx = Math.min(Math.max(0, Math.round(z.x)), nw - 1), sy = Math.min(Math.max(0, Math.round(z.y)), nh - 1)
    return await createImageBitmap(fuente, sx, sy, Math.max(1, Math.min(nw - sx, Math.round(z.w))), Math.max(1, Math.min(nh - sy, Math.round(z.h))),
      { ...cubrir(f, R), resizeQuality: 'high' })
  } catch { return null }
}
function pintarFotoEncima(g: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, f: FotoEncima, R: number, lista: ImageBitmap | null) {
  const { img } = f
  g.save()
  g.beginPath()
  const a = ajustado(f, R)
  g.roundRect(a.x, a.y, a.w, a.h, f.radios.map((r) => ({ x: r.x * R, y: r.y * R })))
  g.clip()
  if (lista) { g.drawImage(lista, a.x, a.y); lista.close() }
  else { // sin el bitmap (no se pudo leer la foto otra vez): como antes, con el lienzo
    const z = f.fuente
    g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'
    g.drawImage(img, z.x, z.y, z.w, z.h, a.x, a.y, a.w, a.h)
  }
  g.restore()
}

async function dibujarComoSvg(hoja: HTMLElement, fontEmbedCSS: string, R: number, fallidas?: { n: number }): Promise<HTMLCanvasElement | OffscreenCanvas> {
  const clon = hoja.cloneNode(true) as HTMLElement
  clon.style.cssText += ';margin:0;box-shadow:none;transform:none;border-radius:0'
  const vivas = [...hoja.querySelectorAll('img')], clonadas = [...clon.querySelectorAll('img')]
  const encima: FotoEncima[] = []
  vivas.forEach((img, i) => {
    const f = fotoParaPintarEncima(img, hoja)
    if (f && clonadas[i]) { encima.push(f); clonadas[i].removeAttribute('src'); clonadas[i].style.visibility = 'hidden' }
  })
  const recortes = Promise.all(encima.map((f) => fotoRecortada(f, R))) // en paralelo, mientras se arma y decodifica el SVG
  await Promise.all(clonadas.map(async (img) => {
    const src = img.getAttribute('src')
    if (src && !src.startsWith('data:')) img.setAttribute('src', await imagenComoDato(new URL(src, location.href).href, fallidas))
    img.removeAttribute('crossorigin'); img.removeAttribute('srcset'); img.removeAttribute('loading')
  }))
  // Los contenedores de la vista previa van sin caja (sin márgenes, bordes ni escala): solo dan las mismas reglas que en pantalla
  let html = new XMLSerializer().serializeToString(clon)
  for (let a = hoja.parentElement; a && a !== document.body; a = a.parentElement) {
    html = `<${a.localName} xmlns="http://www.w3.org/1999/xhtml" class="${atributo(a.className)}" style="${SIN_CAJA}">${html}</${a.localName}>`
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${HOJA.ancho}" height="${HOJA.alto}"><foreignObject width="100%" height="100%">`
    + `<div xmlns="http://www.w3.org/1999/xhtml" style="${SIN_CAJA}"><style><![CDATA[${enCdata(fontEmbedCSS)}
${enCdata(estilosDeLaApp())}]]></style>${html}</div></foreignObject></svg>`
  const img = new Image()
  img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg) // como data: (con blob: el lienzo quedaría bloqueado)
  try { await img.decode() } catch (e) { // el dibujo falla: las fotos ya recortadas se sueltan (memoria) antes de seguir
    for (const b of await recortes) b?.close()
    throw e
  }
  // Lienzo fuera de pantalla: se entrega al trabajador de compresión sin copiar sus 14 MB (transferToImageBitmap)
  const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(HOJA.ancho * R, HOJA.alto * R) : Object.assign(document.createElement('canvas'), { width: HOJA.ancho * R, height: HOJA.alto * R })
  const g = c.getContext('2d') as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, c.width, c.height)
  g.drawImage(img, 0, 0, c.width, c.height)
  const listas = await recortes
  encima.forEach((f, i) => pintarFotoEncima(g, f, R, listas[i]))
  return c
}

// Si el dibujo rápido falla se usa html-to-image (3–5 s por hoja en el celular). Antes pasaba EN SILENCIO y por eso nadie
// supo que en producción siempre fallaba: ahora queda en la consola (una vez por página) con el motivo.
let avisado = false
function avisarDibujoLento(e: unknown) {
  if (avisado) return
  avisado = true
  console.warn('PDF: el dibujo rápido falló y se usa el lento (html-to-image):', e)
}

const jpeg = (c: HTMLCanvasElement, calidad: number) => new Promise<Uint8Array>((ok, mal) =>
  c.toBlob((b) => (b ? b.arrayBuffer().then((x) => ok(new Uint8Array(x)), mal) : mal(new Error('No se pudo dibujar la hoja'))), 'image/jpeg', calidad))

// ── Compresión en otro núcleo (codificar.worker.ts). Si el navegador no tiene trabajadores con lienzo, se hace aquí ──
type Recuadro = { x: number; y: number; w: number; h: number }
let trabajador: Worker | null | undefined
const pendientes = new Map<number, { ok: (r: { fondo: Uint8Array; fotos: Uint8Array[] }) => void; mal: (e: Error) => void }>()
let siguienteId = 0
function elTrabajador(): Worker | null {
  if (trabajador !== undefined) return trabajador
  try {
    if (typeof OffscreenCanvas === 'undefined' || !('convertToBlob' in OffscreenCanvas.prototype)) return (trabajador = null)
    const t = new Worker(new URL('./codificar.worker.ts', import.meta.url), { type: 'module' })
    t.onmessage = (e) => {
      const p = pendientes.get(e.data.id)
      if (!p) return
      pendientes.delete(e.data.id)
      if (e.data.error) p.mal(new Error(e.data.error)); else p.ok(e.data)
    }
    t.onerror = t.onmessageerror = () => { for (const p of pendientes.values()) p.mal(new Error('El trabajador de compresión falló')); pendientes.clear(); t.terminate(); trabajador = null }
    return (trabajador = t)
  } catch { return (trabajador = null) }
}
async function comprimirAqui(fuente: HTMLCanvasElement | ImageBitmap, recuadros: Recuadro[]) {
  let dibujo: HTMLCanvasElement
  if (fuente instanceof HTMLCanvasElement) dibujo = fuente
  else { dibujo = Object.assign(document.createElement('canvas'), { width: fuente.width, height: fuente.height }); dibujo.getContext('2d')!.drawImage(fuente, 0, 0); fuente.close() }
  const fotos = await Promise.all(recuadros.map(async (f) => {
    const c = document.createElement('canvas')
    c.width = Math.max(1, Math.round(f.w * CALIDAD.escalaFoto)); c.height = Math.max(1, Math.round(f.h * CALIDAD.escalaFoto))
    const cg = c.getContext('2d')!
    cg.imageSmoothingQuality = 'high'
    cg.drawImage(dibujo, f.x, f.y, f.w, f.h, 0, 0, c.width, c.height)
    return jpeg(c, CALIDAD.foto)
  }))
  const g = dibujo.getContext('2d')!
  g.fillStyle = '#ffffff'
  for (const f of recuadros) g.fillRect(f.x + MARGEN_FOTO, f.y + MARGEN_FOTO, f.w - 2 * MARGEN_FOTO, f.h - 2 * MARGEN_FOTO)
  const fondo = await jpeg(dibujo, CALIDAD.fondo)
  dibujo.width = dibujo.height = 0
  return { fondo, fotos }
}
async function comprimir(dibujo: HTMLCanvasElement | OffscreenCanvas, recuadros: Recuadro[]): Promise<{ fondo: Uint8Array; fotos: Uint8Array[] }> {
  const t = elTrabajador()
  if (!t) return comprimirAqui(dibujo instanceof HTMLCanvasElement ? dibujo : dibujo.transferToImageBitmap(), recuadros)
  // OffscreenCanvas: se entrega sin copiar. Lienzo normal (respaldo html-to-image): se copia
  const bitmap = dibujo instanceof HTMLCanvasElement ? await createImageBitmap(dibujo) : dibujo.transferToImageBitmap()
  const id = ++siguienteId
  const r = new Promise<{ fondo: Uint8Array; fotos: Uint8Array[] }>((ok, mal) => {
    pendientes.set(id, { ok, mal })
    // Si el trabajador no responde en 60 s (sin memoria en el celular) se descarta y se crea otro: antes el turno de
    // compresión no se soltaba nunca y «Compartir» quedaba en «Preparando hoja N…» para siempre
    setTimeout(() => {
      if (!pendientes.has(id)) return
      for (const p of pendientes.values()) p.mal(new Error('El trabajador de compresión no respondió'))
      pendientes.clear(); t.terminate(); trabajador = undefined
    }, 60000)
  })
  t.postMessage({ id, dibujo: bitmap, recuadros, margen: MARGEN_FOTO, calidad: CALIDAD }, [bitmap])
  return r.then((x) => { if (dibujo instanceof HTMLCanvasElement) dibujo.width = dibujo.height = 0; return x })
    .catch(() => { // el trabajador falló: con el lienzo normal se hace aquí; el fuera de pantalla ya se entregó y se dibuja de nuevo al compartir
      if (dibujo instanceof HTMLCanvasElement) return comprimirAqui(dibujo, recuadros)
      throw new Error('No se pudo comprimir la hoja')
    })
}
// Como mucho 2 hojas esperando compresión: cada una ocupa ~14 MB de memoria hasta comprimirse (en el celular importa)
const COMPRIMIENDO_MAX = 2
let comprimiendo = 0
const esperanCompresion: (() => void)[] = []
const turnoDeCompresion = () => (comprimiendo < COMPRIMIENDO_MAX ? (comprimiendo++, Promise.resolve()) : new Promise<void>((ok) => esperanCompresion.push(() => { comprimiendo++; ok() })))
const soltarCompresion = () => { comprimiendo--; esperanCompresion.shift()?.() }
const enProceso = new Map<string, Promise<Dibujo>>()

/**
 * Dibuja la hoja (o la toma de la memoria o del navegador si no cambió). La cola solo cubre el DIBUJO (lo que lee la
 * página); la compresión sigue en otro núcleo mientras se dibuja la siguiente. Las que tienen fotos sin cargar no se guardan.
 */
/** `vigente`: la hoja no cambió mientras se dibujaba (si cambió, el PDF la vuelve a dibujar con lo que se ve ahora). */
type Dibujo = { d: HojaDibujada; sinCargar: number; vigente: boolean }
type Paso = { listo: Dibujo; trabajo?: undefined } | { trabajo: Promise<Dibujo>; listo?: undefined }
function iniciarDibujo(hoja: HTMLElement): Promise<Paso> {
  return enCola(async (): Promise<Paso> => {
    const firma = huella(hoja) // al momento de dibujar: si cambió mientras esperaba en la cola, vale lo nuevo
    const ya = listas.get(firma) ?? await leerDeDisco(firma)
    if (ya) { recordar(firma, ya); return { listo: { d: ya, sinCargar: 0, vigente: true } } }
    const enCurso = enProceso.get(firma)
    if (enCurso) return { listo: await enCurso }
    // Una hoja que ya no está en la pantalla (la lista se volvió a armar mientras esperaba) no se puede medir: todo da 0
    if (!enPantalla(hoja)) throw new HojaFuera()
    await turnoDeCompresion()
    try {
      const { toCanvas, getFontEmbedCSS } = await import('html-to-image')
      await document.fonts.ready
      fuentesIncrustadas ??= getFontEmbedCSS(hoja).catch(() => '') // las fuentes se incrustan una sola vez
      const fontEmbedCSS = await fuentesIncrustadas
      const fallidas = { n: 0 } // imágenes que no se pudieron leer para incrustarlas (recuadro gris)
      const sinCargarVivas = await fotosQueNoCargan(hoja)
      const R = CALIDAD.escala
      const aMm = MM.ancho / (HOJA.ancho * R) // px del dibujo → mm
      const dibujo = await dibujarComoSvg(hoja, fontEmbedCSS, R, fallidas).catch((e) => { avisarDibujoLento(e); return toCanvas(hoja, {
        pixelRatio: R, backgroundColor: '#ffffff', fontEmbedCSS, cacheBust: false, imagePlaceholder: SIN_FOTO,
        width: HOJA.ancho, height: HOJA.alto, style: { transform: 'none', margin: '0', boxShadow: 'none' },
      }) })
      const recuadros = recuadrosDeFotos(hoja).map((r) => ({ x: Math.round(r.x * R), y: Math.round(r.y * R), w: Math.round(r.w * R), h: Math.round(r.h * R) }))
      const caja = hoja.getBoundingClientRect()
      const escala = caja.width / HOJA.ancho // la vista previa puede estar reducida en el celular
      const enlaces = [...hoja.querySelectorAll<HTMLElement>('[data-enlace]')].map((e) => {
        const r = e.getBoundingClientRect()
        return {
          url: e.dataset.enlace!, x: ((r.left - caja.left) / escala) * (MM.ancho / HOJA.ancho), y: ((r.top - caja.top) / escala) * (MM.alto / HOJA.alto),
          w: (r.width / escala) * (MM.ancho / HOJA.ancho), h: (r.height / escala) * (MM.alto / HOJA.alto),
        }
      })
      // Vigente: sigue en la pantalla, con su tamaño, y no cambió mientras se dibujaba. Si se desmontó a mitad del dibujo,
      // sus medidas valen 0 (enlaces NaN, fotos perdidas): no se guarda y el PDF la vuelve a dibujar (RC-23)
      const vigente = enPantalla(hoja) && firma === huella(hoja)
      const sinCargar = sinCargarVivas + fallidas.n
      const trabajo = comprimir(dibujo, recuadros).then(({ fondo, fotos }) => {
        const d: HojaDibujada = { fondo, fotos: fotos.map((datos, i) => ({ datos, x: recuadros[i].x * aMm, y: recuadros[i].y * aMm, w: recuadros[i].w * aMm, h: recuadros[i].h * aMm })), enlaces }
        if (!sinCargar && vigente && medidasValidas(d)) { recordar(firma, d); void guardarEnDisco(firma, d) }
        return { d, sinCargar, vigente }
      }).finally(() => { soltarCompresion(); enProceso.delete(firma) })
      enProceso.set(firma, trabajo)
      return { trabajo }
    } catch (e) { soltarCompresion(); throw e }
  })
}

export const respiro = () => new Promise<void>((ok) => {
  const w = window as unknown as { requestIdleCallback?: (f: () => void, o?: { timeout: number }) => void }
  if (w.requestIdleCallback) w.requestIdleCallback(() => ok(), { timeout: 150 }); else setTimeout(ok, 30)
})

/**
 * Deja listas por adelantado las hojas: primero trae del navegador las que ya se dibujaron antes (al instante) y luego
 * dibuja, en segundo plano y de una en una, las que falten (dejando respirar a la pantalla entre hoja y hoja). Se detiene
 * en cuanto `sigue()` dice que no (cambió algo o se está compartiendo).
 */
export async function prepararHojas(hojas: HTMLElement[], sigue: () => boolean, avance?: () => void): Promise<void> {
  for (const hoja of hojas) {
    if (!sigue()) return
    if (hoja.isConnected && !hojaLista(hoja) && await traerDeDisco(hoja)) avance?.()
  }
  for (const hoja of hojas) {
    await respiro()
    if (!sigue()) return
    if (!hoja.isConnected || hojaLista(hoja)) continue
    if (hoja.querySelector('img[data-espera]')) continue // sus fotos aún vienen: al llegar cambia la hoja y se vuelve a programar
    // Se espera solo el DIBUJO: la compresión sigue en otro núcleo mientras se dibuja la siguiente
    const paso = await iniciarDibujo(hoja).catch(() => null) // si una falla, se reintenta al compartir
    if (paso?.trabajo) void paso.trabajo.then(() => avance?.(), () => undefined); else avance?.()
  }
}

// El PDF completo también se arma por adelantado cuando todas las hojas están listas (armarlo tarda unos segundos en el
// celular, y Chrome solo deja abrir el menú de compartir unos segundos después del toque). Se reutiliza si el título y
// la huella de cada hoja son los mismos: si algo cambió, se arma de nuevo con lo que se ve.
let pdfListo: { firma: string; pdf: Blob } | null = null
const firmaPdf = (hojas: HTMLElement[], titulo: string) => `${titulo}|${hojas.map(huella).join(',')}`

/** Arma el PDF en segundo plano si todas las hojas ya están dibujadas (y nada cambió mientras tanto). */
export async function prepararPdf(hojas: HTMLElement[], titulo: string, sigue: () => boolean): Promise<boolean> {
  if (!hojas.length || !hojas.every(hojaLista)) return false
  if (pdfListo?.firma === firmaPdf(hojas, titulo)) return true
  await respiro()
  if (!sigue() || !hojas.every((h) => h.isConnected)) return false
  await generarPdf(hojas, titulo)
  return true
}

const armando = new Map<string, Promise<{ pdf: Blob; sinCargar: number }>>()
export async function generarPdf(hojas: HTMLElement[], titulo: string, avance?: (hecho: number, total: number) => void): Promise<{ pdf: Blob; sinCargar: number }> {
  const firma = firmaPdf(hojas, titulo)
  if (pdfListo?.firma === firma) { avance?.(hojas.length, hojas.length); return { pdf: pdfListo.pdf, sinCargar: 0 } }
  // Si ya se está armando el mismo PDF (en segundo plano), se espera ese en vez de armar otro a la vez
  const enCurso = armando.get(firma)
  if (enCurso) { const r = await enCurso; avance?.(hojas.length, hojas.length); return r }
  const trabajo = armarPdf(hojas, titulo, firma, avance)
  armando.set(firma, trabajo)
  try { return await trabajo } finally { armando.delete(firma) }
}
async function armarPdf(hojas: HTMLElement[], titulo: string, firma: string, avance?: (hecho: number, total: number) => void): Promise<{ pdf: Blob; sinCargar: number }> {
  const { jsPDF } = await import('jspdf')
  const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true })
  pdf.setProperties({ title: titulo.normalize('NFD').replace(/\p{M}/gu, ''), creator: 'AutoPublicador' }) // los metadatos del PDF no admiten tildes
  let sinCargar = 0
  // Se dibujan en orden y se comprimen en paralelo (otro núcleo); las ya dibujadas salen de la memoria al instante
  const resultados: Promise<Dibujo>[] = []
  for (const hoja of hojas) {
    const paso = await iniciarDibujo(hoja)
    resultados.push(paso.listo ? Promise.resolve(paso.listo) : paso.trabajo!)
    avance?.(resultados.length - 1, hojas.length)
  }
  for (const [i, hoja] of hojas.entries()) {
    let r = await resultados[i]
    if (!r.vigente && hoja.isConnected) { // la hoja cambió mientras se dibujaba: se dibuja otra vez con lo que se ve ahora
      const p = await iniciarDibujo(hoja)
      r = p.listo ?? await p.trabajo!
    }
    // La vista previa se volvió a armar mientras se armaba el PDF (llegó una actualización del catálogo): se avisa claro en
    // vez de meter una hoja medida fuera de la pantalla
    if (!hoja.isConnected || !medidasValidas(r.d)) throw new HojaFuera()
    sinCargar += r.sinCargar
    if (i) pdf.addPage('a4', 'portrait')
    pdf.addImage(r.d.fondo, 'JPEG', 0, 0, MM.ancho, MM.alto, undefined, 'NONE')
    for (const f of r.d.fotos) pdf.addImage(f.datos, 'JPEG', f.x, f.y, f.w, f.h, undefined, 'NONE')
    for (const e of r.d.enlaces) pdf.link(e.x, e.y, e.w, e.h, { url: e.url })
  }
  avance?.(hojas.length, hojas.length)
  const blob = pdf.output('blob')
  if (!sinCargar && firma === firmaPdf(hojas, titulo)) pdfListo = { firma, pdf: blob }
  return { pdf: blob, sinCargar }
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
