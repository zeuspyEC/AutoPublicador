// Formatos de texto, dinero y fechas de TODA la app (AutoPublicador, consulta de placas, catálogo y PDF). Antes cada
// pantalla tenía su copia (sinTildes ×6, plano ×2, miles ×4, dinero ×2, fechas ×7); aquí hay una sola de cada una.

/** Quita tildes y diéresis («Ñandú» → «Nandu»), sin cambiar mayúsculas. */
export const sinMarcas = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '')

/** Texto para comparar o buscar: sin tildes y en minúsculas («Camión» → «camion»). */
export const plano = (s: string) => sinMarcas(s).toLowerCase()

/** «13900» → «13.900» (miles con punto, como se escribe en Ecuador). Vacío si no hay número. */
export const miles = (d: string | number) => (d === '' || d === null || d === undefined ? '' : (+d).toLocaleString('es-EC').replace(/,/g, '.'))

/** «$3.990» (sin centavos si es redondo; «$3.990,50» si los tiene). */
export const precio = (n: number) => `$${n.toLocaleString('es-EC', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`

/** El precio de venta de un vehículo: sin precio (0, p. ej. llegó solo por la carpeta de fotos) dice «Precio pendiente», nunca «$0». */
export const precioVenta = (n: number) => (n > 0 ? precio(n) : 'Precio pendiente')

/** «$1.707,17» (siempre con centavos: valores del SRI). */
export const dinero = (n: number) => `$${n.toLocaleString('es-EC', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** «98.000 km». */
export const km = (n: number) => `${n.toLocaleString('es-EC')} km`

/** «2 de diciembre de 2026». */
export const fechaLarga = (d = new Date()) => d.toLocaleDateString('es-EC', { day: 'numeric', month: 'long', year: 'numeric' })

/** «2 dic 2026». */
export const fechaCorta = (iso: string) => new Date(iso).toLocaleDateString('es-EC', { dateStyle: 'medium' })

/** «2 dic 2026, 21:40». */
export const fechaHora = (iso: string) => new Date(iso).toLocaleString('es-EC', { dateStyle: 'medium', timeStyle: 'short' })

// ---------- negritas para Facebook ----------
// Facebook no acepta formato al pegar, pero sí letras «negritas» de Unicode (Matemáticas Sans-Serif Negrita, U+1D5D4…):
// son caracteres propios, así que se conservan al pegar en Facebook, WhatsApp o el bloc de notas. Las letras con tilde
// y la ñ no tienen versión negrita y se dejan normales («𝗗Í𝗔», «𝗔ñ𝗼»): con la marca combinada («𝗜» + «◌́») muchas fuentes
// dibujan cuadritos en toda la palabra (comprobado en el Bloc de notas de Windows, 2026-12-20).
const A_NEGRITA = 0x1d5d4, a_NEGRITA = 0x1d5ee, CERO_NEGRITA = 0x1d7ec

/** «Kia 2016» → «𝗞𝗶𝗮 𝟮𝟬𝟭𝟲». Solo cambia letras sin tilde y números; tildes, ñ, emojis, signos y espacios quedan igual. */
export function negrita(s: string): string {
  return s.normalize('NFC').replace(/[A-Za-z0-9](?!\p{M})/gu, (c) => {
    const k = c.charCodeAt(0)
    return String.fromCodePoint(k <= 57 ? CERO_NEGRITA + k - 48 : k <= 90 ? A_NEGRITA + k - 65 : a_NEGRITA + k - 97)
  })
}

/** Devuelve el texto normal (deshace `negrita`): NFKC convierte las letras matemáticas en las de siempre. */
export const sinNegrita = (s: string) => s.replace(/[\u{1D400}-\u{1D7FF}]\p{M}*/gu, (x) => x.normalize('NFKC'))

/** Cómo se copian títulos y descripciones: con lo importante en negrita (recomendado), todo en negrita o sin negritas. */
export type ModoNegrita = 'destacado' | 'todo' | 'ninguna'
export const MODOS_NEGRITA: { id: ModoNegrita; nombre: string; ayuda: string }[] = [
  { id: 'destacado', nombre: 'Lo importante', ayuda: 'Gancho, precio y encabezados en negrita; marca, modelo y año normales para que se encuentren al buscar.' },
  { id: 'todo', nombre: 'Todo', ayuda: 'Todo el texto en negrita (menos el teléfono, para que se pueda marcar).' },
  { id: 'ninguna', nombre: 'Sin negritas', ayuda: 'Texto normal, como antes.' },
]

// El teléfono («0987.654.321», «0987--654--321») y los enlaces nunca se tocan: siguen sirviendo para llamar o abrir
const INTOCABLE = /https?:\/\/\S+|wa\.me\/\S+|\+?\d{2,4}(?:[ .\-–—]+\d{2,4}){2,}/g
const PRECIO_RE = /\$\s?\d[\d.,]*/g

/** Aplica `f` solo a lo que no es teléfono ni enlace. */
function fueraDeIntocables(s: string, f: (x: string) => string): string {
  let r = '', i = 0
  for (const m of s.matchAll(INTOCABLE)) { r += f(s.slice(i, m.index)) + m[0]; i = m.index! + m[0].length }
  return r + f(s.slice(i))
}

/** Negrita en todo menos las palabras protegidas (marca, modelo, año…), comparadas sin tildes ni mayúsculas. */
function negritaMenos(s: string, protegidas: Set<string>): string {
  if (!protegidas.size) return negrita(s)
  return s.replace(/[\p{L}\p{N}][\p{L}\p{N}\p{M}.\-/]*/gu, (w) => (protegidas.has(plano(w)) ? w : negrita(w)))
}

const protegidasDe = (ps: string[]) => new Set(ps.flatMap((p) => plano(p).split(/\s+/)).filter((w) => w.length > 0))

/** Una línea de descripción en modo «Lo importante»: encabezados en MAYÚSCULAS enteros, «Etiqueta:» y precios. */
function lineaDestacada(l: string): string {
  const letras = l.replace(/[^\p{L}]/gu, '')
  if (letras.length >= 3 && letras === letras.toLocaleUpperCase('es')) return negrita(l)
  const m = /^([^\p{L}\p{N}]*)([\p{L}][^:\n]{0,28}:)(\s.*)?$/u.exec(l)
  const resto = (s: string) => s.replace(PRECIO_RE, negrita)
  if (m && !/https?$/.test(m[2])) return m[1] + negrita(m[2]) + resto(m[3] ?? '')
  return resto(l)
}

/**
 * Prepara un texto para pegarlo en Facebook con negritas. `protegidas`: palabras que quedan normales en «Lo importante»
 * (marca, modelo, versión y año), porque así las encuentra la búsqueda. El teléfono y los enlaces nunca cambian.
 */
export function conNegritas(texto: string, modo: ModoNegrita, protegidas: string[] = [], tipo: 'titulo' | 'descripcion' = 'titulo'): string {
  if (modo === 'ninguna' || !texto) return texto
  if (modo === 'todo') return fueraDeIntocables(texto, negrita)
  if (tipo === 'titulo') { const p = protegidasDe(protegidas); return fueraDeIntocables(texto, (s) => negritaMenos(s, p)) }
  return texto.split('\n').map((l) => fueraDeIntocables(l, lineaDestacada)).join('\n')
}
