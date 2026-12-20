// Foto con precio: la foto principal de un vehículo dentro de un marco de Tu Primer Carro (logo, nombre, año, precio y
// el teléfono para más información), lista para subir a Facebook. Colores y letras de la marca (los del PDF y la app):
// azul marino, amarillo y Barlow Condensed en cursiva gruesa. El vehículo siempre se ve ENTERO (el encuadre del PDF):
// solo el nombre va encima, sobre un degradado en la parte baja de la foto.
// Se dibuja en un lienzo del navegador, sin servicios externos.
import { LOGO } from './marca'
import type { Recorte } from './objetos'

export const ANCHO_TARJETA = 1080
export const ALTO_TARJETA = 1350 // 4:5, el formato vertical que Facebook muestra más grande en el celular

export interface DatosTarjeta {
  foto: Blob
  /** Parte de la foto que se muestra (fracciones; `recorteFoto` con el encuadre del servidor). Sin él, centrada. */
  recorte?: Recorte | null
  nombre: string // «Kia Rio 1.4L»
  anio: string
  detalles: string[] // «85.000 km», «Manual»
  precio: string // «$11.500»
  precioAnterior?: string // «$12.500» si bajó
  negociable: boolean
  telefono: string // «098 765 4321»
  ubicacion: string // solo el sector
}

const MARINO = '#0c1a57', PROFUNDO = '#060e33', AMARILLO = '#ffe600', BLANCO = '#ffffff', AZUL = '#0b4aa2', NARANJA = '#f39200'
const W = ANCHO_TARJETA, H = ALTO_TARJETA, M = 44
const TITULO = (px: number) => `italic 800 ${px}px "Barlow Condensed", "Arial Narrow", sans-serif`
const TEXTO = (peso: number, px: number) => `${peso} ${px}px Barlow, system-ui, sans-serif`
type Ctx = CanvasRenderingContext2D

let logo: Promise<ImageBitmap> | null = null
const cargarLogo = () => (logo ??= fetch(LOGO).then((r) => r.blob()).then((b) => createImageBitmap(b)))

/** Achica la letra hasta que el texto quepa en el ancho (nunca se corta ni se sale del marco). Devuelve el tamaño. */
function ajustar(ctx: Ctx, texto: string, fuente: (px: number) => string, px: number, ancho: number, min = 28): number {
  let t = px
  ctx.font = fuente(t)
  while (ctx.measureText(texto).width > ancho && t > min) { t -= 2; ctx.font = fuente(t) }
  return t
}
const redondo = (ctx: Ctx, x: number, y: number, w: number, h: number, r: number) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r) }

function fondo(ctx: Ctx) {
  ctx.fillStyle = MARINO; ctx.fillRect(0, 0, W, H)
  ctx.save(); ctx.globalAlpha = 0.06; ctx.fillStyle = BLANCO
  for (let x = -H; x < W; x += 90) { ctx.beginPath(); ctx.moveTo(x, H); ctx.lineTo(x + 40, H); ctx.lineTo(x + 40 + H * 0.6, 0); ctx.lineTo(x + H * 0.6, 0); ctx.fill() }
  ctx.restore()
}

/** El logo sobre una placa blanca redondeada (es azul con borde blanco: sobre el marino necesita fondo claro). */
function placaLogo(ctx: Ctx, marca: ImageBitmap, x: number, y: number, alto: number) {
  const ancho = Math.round(marca.width * (alto - 22) / marca.height) + 34
  const x0 = x
  ctx.fillStyle = BLANCO; redondo(ctx, x0, y, ancho, alto, 18); ctx.fill()
  ctx.drawImage(marca, x0 + 17, y + 11, ancho - 34, alto - 22)
  return ancho
}

/** Tamaño del recuadro de la foto (lo usa también quien pide la foto, para pedirla al tamaño justo). */
export const RECUADRO_FOTO = { ancho: ANCHO_TARJETA, alto: 900 }

/**
 * La foto llenando su recuadro con el mismo encuadre del catálogo y el PDF (`recorteFoto`: el vehículo entero y centrado);
 * sin encuadre, centrada («cover», como las miniaturas).
 */
function zonaFoto(ctx: Ctx, foto: ImageBitmap, recorte: Recorte | null | undefined, x: number, y: number, w: number, h: number) {
  const r = recorte ?? (() => {
    const a = w / h, fa = foto.width / foto.height
    return fa > a ? { x: (1 - a / fa) / 2, y: 0, w: a / fa, h: 1 } : { x: 0, y: (1 - fa / a) / 2, w: 1, h: fa / a }
  })()
  ctx.drawImage(foto, r.x * foto.width, r.y * foto.height, r.w * foto.width, r.h * foto.height, x, y, w, h)
}

/** «PRECIO NEGOCIABLE», «PRECIO» o «ANTES $12.500» tachado. */
function etiquetaPrecio(ctx: Ctx, d: DatosTarjeta, x: number, y: number, color: string, alinear: CanvasTextAlign = 'center') {
  const e = d.precioAnterior ? `ANTES ${d.precioAnterior}` : d.negociable ? 'PRECIO NEGOCIABLE' : 'PRECIO'
  ctx.font = TEXTO(800, 30); ctx.fillStyle = color; ctx.textAlign = alinear
  ctx.fillText(e, x, y)
  if (d.precioAnterior) {
    const w = ctx.measureText(e).width, antes = ctx.measureText('ANTES ').width
    const x0 = alinear === 'center' ? x - w / 2 : alinear === 'right' ? x - w : x
    ctx.fillRect(x0 + antes, y - 11, w - antes, 4)
  }
}

/** Pie: más información por WhatsApp, el número grande y el sector (nunca la dirección exacta). */
function pie(ctx: Ctx, d: DatosTarjeta, alto = 150) {
  const y = H - alto
  ctx.fillStyle = AMARILLO; ctx.fillRect(0, y, W, alto)
  ctx.fillStyle = NARANJA; ctx.fillRect(0, y, W, 8)
  ctx.fillStyle = MARINO; ctx.textBaseline = 'middle'; ctx.textAlign = 'left'
  ctx.font = TEXTO(800, 26); ctx.fillText('MÁS INFORMACIÓN POR WHATSAPP', M, y + alto * 0.3)
  ajustar(ctx, d.telefono, TITULO, Math.round(alto * 0.52), 600, 44); ctx.fillText(d.telefono, M, y + alto * 0.7)
  if (d.ubicacion) {
    ctx.textAlign = 'right'
    ajustar(ctx, d.ubicacion, (px) => TEXTO(700, px), 30, W - 2 * M - 640, 18)
    ctx.fillText(d.ubicacion, W - M, y + alto * 0.7)
  }
  ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left'
}

/**
 * Diseño elegido por el dueño (2026-12-20, «Portada»): cabecera delgada con el logo y «DISPONIBLE»; la foto grande de
 * borde a borde (con el encuadre del PDF) con el nombre y el año sobre un degradado; una banda delgada con el precio en una placa
 * amarilla inclinada con sombra dura (el número marino liso, como en el catálogo) y los datos al lado; y el contacto en el pie.
 */
function portada(ctx: Ctx, d: DatosTarjeta, foto: ImageBitmap, marca: ImageBitmap) {
  const altoCab = 112, fh = RECUADRO_FOTO.alto, altoPie = 132
  // Cabecera
  ctx.fillStyle = PROFUNDO; ctx.fillRect(0, 0, W, altoCab)
  placaLogo(ctx, marca, M - 10, 14, altoCab - 28)
  ctx.textAlign = 'right'; ctx.fillStyle = AMARILLO; ctx.font = TITULO(54); ctx.textBaseline = 'middle'
  ctx.fillText('DISPONIBLE', W - M, altoCab / 2)
  const fin = W - M - ctx.measureText('DISPONIBLE').width - 22
  for (let i = 0; i < 3; i++) { ctx.save(); ctx.translate(fin - i * 24, altoCab / 2); ctx.transform(1, 0, -0.35, 1, 0, 0); ctx.fillRect(-7, -20, 12, 40); ctx.restore() }
  ctx.textBaseline = 'alphabetic'
  // Foto con el nombre y el año sobre el degradado
  const fy = altoCab
  zonaFoto(ctx, foto, d.recorte, 0, fy, W, fh)
  const g = ctx.createLinearGradient(0, fy + fh - 220, 0, fy + fh)
  g.addColorStop(0, 'rgba(6,14,51,0)'); g.addColorStop(1, 'rgba(6,14,51,0.9)')
  ctx.fillStyle = g; ctx.fillRect(0, fy + fh - 220, W, 220)
  ctx.textAlign = 'right'; ctx.fillStyle = AMARILLO
  ctx.font = TITULO(78); const anchoAnio = ctx.measureText(d.anio).width
  ctx.fillText(d.anio, W - M, fy + fh - 32)
  ctx.textAlign = 'left'; ctx.fillStyle = BLANCO
  const nombre = d.nombre.toUpperCase()
  ajustar(ctx, nombre, TITULO, 78, W - 2 * M - anchoAnio - 40, 42)
  ctx.fillText(nombre, M, fy + fh - 32)
  ctx.fillStyle = AMARILLO; ctx.fillRect(0, fy + fh, W, 7)

  // Banda: placa del precio inclinada con sombra dura (izquierda) y los datos (derecha)
  const by = fy + fh + 7, alto = H - altoPie - by, ph = alto - 36, py = by + 16, pw = 560
  const placa = (x: number, y: number, color: string) => {
    ctx.save(); ctx.translate(x, y); ctx.transform(1, 0, -0.14, 1, ph * 0.14, 0)
    ctx.fillStyle = color; redondo(ctx, 0, 0, pw, ph, 16); ctx.fill(); ctx.restore()
  }
  // Precio como en el catálogo y el PDF (elegido por el dueño): número marino liso sobre la placa amarilla con sombra dura
  placa(M + 10, py + 10, PROFUNDO); placa(M, py, AMARILLO)
  etiquetaPrecio(ctx, d, M + pw / 2 + 6, py + 40, MARINO)
  ctx.textAlign = 'center'; ctx.fillStyle = MARINO
  ajustar(ctx, d.precio, TITULO, 118, pw - 80, 64)
  ctx.fillText(d.precio, M + pw / 2, py + ph - 20)
  ctx.textAlign = 'left'
  const x0 = M + pw + 44, ancho = W - M - x0
  ctx.font = TEXTO(700, 30)
  const filas: string[][] = [[]]; let usado = 0
  for (const t of d.detalles.filter(Boolean)) {
    const w = ctx.measureText(t).width + 36 + 10
    if (usado + w > ancho && filas.at(-1)!.length) { if (filas.length === 2) break; filas.push([]); usado = 0 }
    filas.at(-1)!.push(t); usado += w
  }
  const total = filas.length * 52 + (filas.length - 1) * 12
  filas.forEach((fila, i) => {
    let cx = x0
    const cy = by + (alto - total) / 2 + i * 64
    for (const t of fila) {
      const w = ctx.measureText(t).width + 36
      ctx.fillStyle = AZUL; redondo(ctx, cx, cy, w, 52, 26); ctx.fill()
      ctx.fillStyle = BLANCO; ctx.fillText(t, cx + 18, cy + 37)
      cx += w + 10
    }
  })
  pie(ctx, d, altoPie)
}

/** Dibuja la tarjeta y la entrega como JPEG de 1080 × 1350. */
export async function tarjetaVehiculo(d: DatosTarjeta): Promise<Blob> {
  await Promise.all([TITULO(100), TEXTO(700, 40), TEXTO(800, 40)].map((f) => document.fonts?.load(f)))
  const [foto, marca] = await Promise.all([createImageBitmap(d.foto), cargarLogo()])
  const lienzo = document.createElement('canvas')
  lienzo.width = W; lienzo.height = H
  const ctx = lienzo.getContext('2d')!
  fondo(ctx)
  portada(ctx, d, foto, marca)
  foto.close()
  return new Promise((ok, mal) => lienzo.toBlob((b) => (b ? ok(b) : mal(new Error('El navegador no pudo crear la imagen'))), 'image/jpeg', 0.9))
}
