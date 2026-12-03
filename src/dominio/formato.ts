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
