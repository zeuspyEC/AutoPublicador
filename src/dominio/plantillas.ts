// Plantillas de publicación para Facebook Marketplace, basadas en las publicaciones que mejor han funcionado
// (gancho en mayúsculas + datos clave + emojis en el título; detalles, beneficios y contacto en la descripción).
// Cada plantilla omite las líneas cuyos datos no se conocen: nada se inventa.
import { formatearTelefono } from './telefono'
import { aplicarCambios, type Seleccion } from './retoques'
import { beneficiosCoherentes, contradice, faltanEn, notasCoherentes, propias, vigentes } from './etiquetas'
import { TIPO_MOTO, UBICACION_PREDETERMINADA, VEHICULO_VACIO, type Beneficio, type Perfil, type RespuestaPropia, type Vehiculo } from './tipos'
import { dinero, miles } from './formato'

export interface Variante {
  id: string
  nombre: string
  texto: string
  grupo?: string // tipo de título («Remate», «Llévate»…): las variantes se muestran agrupadas
  recomendado?: string // por qué la app lo recomienda para este vehículo («destaca el bajo kilometraje…»)
}

export interface Contexto {
  v: Vehiculo
  perfil: Perfil
  beneficios: Beneficio[]
  ubicacion?: string
  respuestas?: RespuestaPropia[] // respuestas rápidas escritas por el vendedor
}

/** Límite práctico del título en Marketplace: lo que pasa de aquí se corta en la vista previa. */
export const LIMITE_TITULO = 100

// ---------- utilidades de redacción ----------
const limpiar = (s: string) => s.replace(/[ \t]+/g, ' ').replace(/ ([,.;:])/g, '$1').replace(/\s*\/\s*$/, '').trim()
const lineas = (...ls: (string | false | undefined | null)[]) => ls.filter((l) => typeof l === 'string').join('\n')
const bloque = (...ls: (string | false | undefined | null)[]) => ls.filter(Boolean) as string[]
const mayus = (s: string) => s.toLocaleUpperCase('es')
/** El vendedor eligió mencionar los valores pendientes del SRI. */
export const conDeuda = (v: Vehiculo) => !!v.mostrarDeuda && +(v.deuda || 0) > 0
/** Sufijo del precio: con la deuda visible, el precio es negociable por ella; si no, el «negociable» de siempre. */
export function sufijoPrecio(v: Vehiculo, normal: string): string {
  if (conDeuda(v)) return ` (${v.negociable ? 'negociable' : 'precio fijo'} · valores pendientes de matrícula: ${dinero(+v.deuda)})`
  return v.negociable ? normal : ' — precio fijo'
}
const minusculaInicial = (s: string) => (/^[A-ZÁÉÍÓÚÑ]{2}/.test(s) ? s : s.charAt(0).toLocaleLowerCase('es') + s.slice(1))
const capitalizar = (s: string) => s.replace(/(^|\s)(\p{L})/gu, (_, a, b) => a + b.toLocaleUpperCase('es'))

function nombreVehiculo(v: Vehiculo, conVersion = true): string {
  return limpiar([v.marca, v.modelo, conVersion ? v.version : ''].join(' '))
}
/** «1.6» → «1.6L»; en motos el cilindraje va en cc («150 cc») y se deja igual. */
function motorL(v: Vehiculo) { return v.motor ? (/cc$/i.test(v.motor) ? v.motor : `${v.motor}L`) : '' }
function anioCorto(v: Vehiculo) { return v.anio ? v.anio.slice(2) : '' }
/** El ícono del vehículo en títulos y descripciones: 🏍️ si es moto, 🚗 si no. */
function icono(v: Vehiculo) { return TIPO_MOTO.test(v.carroceria) ? '🏍️' : '🚗' }
function matriculaCorta(v: Vehiculo) { return v.matricula ? mayus(v.matricula) : '' }
function transmision(v: Vehiculo) { return v.transmision ? mayus(v.transmision) : '' }
function equipoTitulo(v: Vehiculo, n = 2) {
  return v.equipamiento.slice(0, n).map((e) => mayus(e.replace('Techo corredizo', 'Techo').replace('Pantalla Android', 'Pantalla')
    .replace('Cámara de retro', 'Cámara').replace('Aros deportivos', 'Aros').replace('Aire acondicionado', 'A/A'))).join(' + ')
}

function tel(c: Contexto) { return formatearTelefono(c.perfil.telefono, c.perfil.estiloTelefono) }
function ubic(c: Contexto) { return c.ubicacion || UBICACION_PREDETERMINADA }
/** Beneficios que se pueden ofrecer: los de pago van en su bloque fijo y los que contradicen una etiqueta no salen. */
function activos(c: Contexto) { return beneficiosCoherentes(c.v, c.beneficios) }
const ofrece = (c: Contexto, re: RegExp) => activos(c).some((b) => re.test(b))

/** Formas de pago del negocio: solo contado, sin financiamiento; la parte de pago depende de «Recibe cambio». */
export const pagos = (v: Vehiculo) => [
  '💵 VENTA SOLO DE CONTADO: efectivo o tarjeta.',
  ...(v.recibeCambio ? ['🔄 Recibimos tu auto o moto como parte de pago.'] : []),
  '🚫 NO DAMOS FINANCIAMIENTO.',
]

/** Frase de uso según la carrocería (para el párrafo inicial). */
function idealPara(v: Vehiculo): string {
  const c = v.carroceria.toLowerCase()
  if (/moto|cuadr|trici/.test(c)) return 'moverse ágil y económico por la ciudad'
  if (/camioneta|pickup|4x4/.test(c) || /4X4/.test(v.traccion)) return 'trabajo, ciudad y campo'
  if (/suv|jeep/.test(c)) return 'la familia, la ciudad y las salidas de fin de semana'
  if (/hatchback/.test(c)) return 'moverse en la ciudad de forma económica'
  return 'quien busca un carro cómodo, económico y confiable'
}

// ---------- títulos ----------
/** Tipos de título: cada uno con varias redacciones. Todos llevan el PRECIO y el NÚMERO (regla del negocio). */
export const GRUPOS_TITULO: { id: string; nombre: string }[] = [
  { id: 'rebaja', nombre: 'Nuevo precio' },
  { id: 'vendo', nombre: 'Vendo' },
  { id: 'cambio', nombre: 'Vendo o cambio' },
  { id: 'oportunidad', nombre: 'Oportunidad' },
  { id: 'remate', nombre: 'Remate' },
  { id: 'llevate', nombre: 'Llévate' },
  { id: 'ganga', nombre: 'Buen precio' },
  { id: 'urgente', nombre: 'Se vende ya' },
  { id: 'contado', nombre: 'De contado' },
  { id: 'confianza', nombre: 'Papeles y confianza' },
  { id: 'equipo', nombre: 'Equipado' },
  { id: 'pregunta', nombre: 'Pregunta' },
  { id: 'directo', nombre: 'Directo' },
  { id: 'destacado', nombre: 'Lo destacado' },
  { id: 'ventajas', nombre: 'Con ventajas' },
  { id: 'atencion', nombre: 'Llama la atención' },
  { id: 'listo', nombre: 'Listo para rodar' },
  { id: 'precio', nombre: 'Precio al frente' },
  { id: 'anio', nombre: 'Año primero' },
  { id: 'ideal', nombre: 'Ideal para…' },
  { id: 'emocion', nombre: 'Estrena' },
]

/** Pestaña con las mejores opciones para este vehículo (no es un tipo de título: reúne los recomendados). */
export const RECOMENDADOS = 'recomendados'
/** Cuántos títulos se recomiendan (de tipos distintos, para que haya de dónde elegir). */
export const CANTIDAD_RECOMENDADOS = 6

/**
 * Lo que mejor vende de este vehículo, de más a menos fuerte, en el texto que va en el título y en el que explica la
 * recomendación. Solo lo que los datos afirman: nada se inventa.
 */
export function ventajas(c: Contexto): { titulo: string; motivo: string }[] {
  const v = c.v
  const r: { titulo: string; motivo: string }[] = []
  if (bajoDePrecio(v)) r.push({ titulo: `REBAJADO ${`$${miles(String(+v.precioAnterior - +v.precio))}`}`, motivo: 'la rebaja' })
  if (v.kilometraje && +v.kilometraje > 0 && +v.kilometraje < 100000) r.push({ titulo: `SOLO ${miles(v.kilometraje)} KM`, motivo: 'el bajo kilometraje' })
  if (/único dueño/i.test(v.notas)) r.push({ titulo: 'ÚNICO DUEÑO', motivo: 'que es de único dueño' })
  if (v.aTodaPrueba) r.push({ titulo: 'A TODA PRUEBA', motivo: 'que está a toda prueba' })
  if (v.matricula) r.push({ titulo: 'PAPELES AL DÍA', motivo: 'los papeles al día' })
  if (v.ceroMultas) r.push({ titulo: 'CERO MULTAS', motivo: 'cero multas' })
  // Lo que el vendedor escribió en las notas y más se repite en las publicaciones de Ecuador (Marketplace, 2026-12-20)
  for (const [re, titulo, motivo] of NOTAS_QUE_VENDEN) if (re.test(v.notas)) r.push({ titulo, motivo })
  if (v.fullEquipo) r.push({ titulo: 'FULL EQUIPO', motivo: 'que es full equipo' })
  else if (v.equipamiento.length) r.push({ titulo: equipoTitulo(v), motivo: 'el equipamiento' })
  if (/autom/i.test(v.transmision)) r.push({ titulo: 'AUTOMÁTICO', motivo: 'que es automático (muy buscado)' })
  if (/4x4/i.test(v.traccion)) r.push({ titulo: '4X4', motivo: 'el 4x4' })
  if (ofrece(c, /entrega inmediata/i)) r.push({ titulo: 'ENTREGA INMEDIATA', motivo: 'la entrega inmediata' })
  if (v.recibeCambio) r.push({ titulo: 'RECIBO TU AUTO O MOTO', motivo: 'que recibes su carro como parte de pago' })
  if (v.negociable && +v.precio > 0) r.push({ titulo: 'NEGOCIABLE', motivo: 'el precio negociable' })
  return r
}

/** Frases de las notas que dan confianza al comprador: solo salen en el título si el vendedor las escribió. */
const NOTAS_QUE_VENDEN: [RegExp, string, string][] = [
  [/pintura original/i, 'PINTURA ORIGINAL', 'la pintura original'],
  [/(cero|sin|nunca) choques?|nunca choc/i, 'CERO CHOQUES', 'que no tiene choques'],
  [/bien conservad/i, 'BIEN CONSERVADO', 'que está bien conservado'],
  [/mantenimientos? .{0,25}(concesionari|casa comercial|agencia)/i, 'MANTENIMIENTOS DE CASA', 'los mantenimientos en concesionario'],
  [/llantas nuevas/i, 'LLANTAS NUEVAS', 'las llantas nuevas'],
]

/** Parte que nunca se quita al recortar el título (gancho, vehículo y precio). */
type Parte = string | false | undefined | null | { fijo: string }
const fijo = (s: string | false | undefined): Parte => (s ? { fijo: s } : false)

/**
 * Arma el título con el teléfono siempre al final. Si no cabe en el límite de Marketplace, quita las partes opcionales
 * desde el final; el precio, el vehículo y el teléfono nunca se quitan.
 */
function armarTitulo(partes: Parte[], telefono: string, icono = '📲'): string {
  const ps = partes.filter(Boolean) as (string | { fijo: string })[]
  const armar = () => limpiar([limpiar(ps.map((p) => (typeof p === 'string' ? p : p.fijo)).join(' ')).replace(/(\s*[|—/·:]\s*)+$/, ''), telefono && `${icono} ${telefono}`].filter(Boolean).join(' '))
  while ([...armar()].length > LIMITE_TITULO) {
    let i = ps.length - 1
    while (i >= 0 && typeof ps[i] !== 'string') i--
    if (i < 0) break
    ps.splice(i, 1)
  }
  return armar()
}

/** Palabras que en las negritas «Lo importante» quedan normales para que Facebook las encuentre al buscar. */
export const protegidasDe = (v: Vehiculo) => [v.marca, v.modelo, v.version, v.anio]

/** Precio con el formato de Ecuador: «$11.500». */
export const precioTitulo = (v: Vehiculo) => (+v.precio > 0 ? `$${miles(v.precio)}` : '')
/** El precio bajó respecto al anterior (se menciona en títulos, descripciones y respuestas). */
export const bajoDePrecio = (v: Vehiculo) => +v.precio > 0 && +v.precioAnterior > +v.precio

export function titulos(c: Contexto): (Variante & { grupo: string })[] {
  const v = c.v
  const N = mayus(nombreVehiculo(v, false)), NV = mayus(nombreVehiculo(v))
  const M = motorL(v), A = v.anio, T = transmision(v)
  const P = precioTitulo(v)
  const ANT = bajoDePrecio(v) ? `$${miles(v.precioAnterior)}` : ''
  const ahorro = ANT ? `$${miles(String(+v.precioAnterior - +v.precio))}` : ''
  const conP = (f: (p: string) => string) => fijo(P && f(P))
  const mat = v.matricula ? `${matriculaCorta(v)} ✅` : ''
  const km = v.kilometraje ? `${miles(v.kilometraje)} KM` : ''
  const eq = equipoTitulo(v)
  const prueba = v.aTodaPrueba ? 'A TODA PRUEBA' : ''
  const entrega = ofrece(c, /entrega inmediata/i)
  const nego = v.negociable ? 'NEGOCIABLE 🤝' : 'PRECIO FIJO 🔒'
  const carro = /moto/i.test(v.carroceria) ? 'MOTO' : v.carroceria ? mayus(v.carroceria) : 'CARRO'
  const lista: [string, string, Parte[], string?][] = []
  const agregar = (grupo: string, id: string, partes: Parte[], icono?: string) => lista.push([grupo, id, partes, icono])

  // Precio rebajado: va primero porque es lo más llamativo
  if (ANT) {
    agregar('rebaja', 'rebaja', ['🔻 BAJÓ DE PRECIO', fijo(N), fijo(A), fijo(`ANTES ${ANT} ➡️ AHORA ${P}`), M, T])
    agregar('rebaja', 'rebaja-nuevo', ['💥 NUEVO PRECIO', fijo(P), fijo(NV), fijo(A), fijo(`(ANTES ${ANT})`), M, mat])
    agregar('rebaja', 'rebaja-de-a', [fijo(`DE ${ANT} A SOLO ${P}`), '🔥', fijo(N), fijo(A), M, T, prueba])
    agregar('rebaja', 'rebaja-ahorro', [`🤑 AHORRA ${ahorro}:`, fijo(N), fijo(A), fijo(`AHORA ${P}`), `ANTES ${ANT}`, mat], '📞')
  }
  agregar('vendo', 'gancho-cambio', [v.recibeCambio ? 'VENDO//CAMBIO 🔥' : 'VENDO 🔥', fijo(N), fijo(A), M, conP((p) => p), mat, T, prueba, '💯'])
  agregar('vendo', 'explosion', [v.recibeCambio ? 'VENDO//CAMBIO 💥' : 'EN VENTA 💥', fijo(NV), fijo(A), conP((p) => p), v.matricula ? matriculaCorta(v) : '', prueba, '💯✅'])
  agregar('vendo', 'se-vende', ['SE VENDE', fijo(NV), fijo(A), conP((p) => `EN ${p}`), '✅', M, T, km])
  // Lo más usado en Ecuador: «VENDO FLAMANTE…» y el modelo con el año al inicio (se ve aunque Marketplace corte el título)
  agregar('vendo', 'flamante', [`VENDO FLAMANTE`, fijo(N), fijo(A), conP((p) => p), ventajas(c)[0]?.titulo, '✅'])
  agregar('vendo', 'modelo-vendo', [fijo(`${N}${A ? ` ${A}` : ''}`), v.recibeCambio ? 'VENDO O CAMBIO 🔄' : 'VENDO 🔥', conP((p) => p), v.negociable ? 'PRECIO NEGOCIABLE' : 'PRECIO FIJO', mat], '📞')
  agregar('vendo', 'vendo-hermoso', [`${icono(v)} VENDO HERMOSO`, fijo(N), fijo(A), conP((p) => `· ${p}`), M, T, v.color ? mayus(v.color) : ''], '📞')
  if (v.recibeCambio) {
    agregar('cambio', 'recibo-auto', ['💥 RECIBO TU AUTO O MOTO 🔄', fijo(N), fijo(A), conP((p) => p), M])
    agregar('cambio', 'cambio-moto', ['CAMBIO POR MOTO O CARRO 🏍️🚗', fijo(N), fijo(A), conP((p) => p), mat])
    agregar('cambio', 'vendo-o-cambio', ['🔄 VENDO O CAMBIO', fijo(NV), fijo(A), conP((p) => p), '¡TRAE TU CARRO!', M])
    agregar('cambio', 'parte-de-pago', ['🔁 TU CARRO COMO PARTE DE PAGO', fijo(N), fijo(A), conP((p) => p), T], '💬')
  }
  agregar('oportunidad', 'oportunidad', ['VENDO DE OPORTUNIDAD', fijo(nombreVehiculo(v)), fijo(A && `del año ${anioCorto(v)}`), conP((p) => `en ${p}`), v.matricula ? 'papeles al día' : '', v.aTodaPrueba ? 'a toda prueba' : ''])
  agregar('oportunidad', 'oportunidad-rayo', ['⚡ OPORTUNIDAD ⚡', fijo(N), fijo(A), M, conP((p) => `SOLO ${p}`), mat])
  agregar('oportunidad', 'aprovecha', ['🔥 ¡APROVECHA!', fijo(NV), fijo(A), conP((p) => `A ${p}`), T, km])
  agregar('oportunidad', 'oportunidad-unica', ['💎 OPORTUNIDAD ÚNICA:', fijo(N), fijo(A), conP((p) => p), '| NO TE LO PIERDAS ✅'], '📞')
  if (P) {
    agregar('remate', 'remate', ['🔥 REMATO', fijo(N), fijo(A), fijo(P), v.negociable ? '¡NEGOCIABLE! 💥' : '💥', M, T])
    agregar('remate', 'remate-total', ['💥 REMATE 💥', fijo(NV), fijo(A), fijo(`EN ${P}`), M, mat])
    agregar('remate', 'precio-remate', ['🔨 PRECIO DE REMATE', fijo(P), fijo(N), fijo(A), M, T])
    agregar('remate', 'remato-ya', ['REMATO YA 🔥', fijo(N), fijo(A), M, fijo(P), prueba], '💬')
    agregar('llevate', 'llevate', ['🔑 LLÉVATE ESTE', fijo(N), fijo(A), fijo(`POR SOLO ${P}`), M, T])
    agregar('llevate', 'llevalo-hoy', [`¡LLÉVALO HOY! ${icono(v)}`, fijo(NV), fijo(A), fijo(P), mat])
    agregar('llevate', 'llevatelo', [`${icono(v)} LLÉVATELO`, fijo(`EN ${P}`), fijo(N), fijo(A), M, entrega ? '| ENTREGA INMEDIATA 🔑' : T])
    agregar('llevate', 'manejalo', ['🛞 MANÉJALO HOY', fijo(N), fijo(A), fijo(P), T, prueba], '📞')
    agregar('ganga', 'precio-ocasion', ['💰 PRECIO DE OCASIÓN', fijo(N), fijo(A), fijo(P), M, mat])
    agregar('ganga', 'ganga', ['🤑 GANGA', fijo(NV), fijo(A), fijo(`SOLO ${P}`), T, km])
    agregar('ganga', 'buen-precio', ['💲 BUEN PRECIO:', fijo(P), fijo(N), fijo(A), M, km])
    agregar('ganga', 'precio-justo', ['👌 PRECIO JUSTO', fijo(N), fijo(A), fijo(P), prueba, '✅'], '💬')
    agregar('urgente', 'urgente', ['⏰ VENDO URGENTE', fijo(N), fijo(A), fijo(P), M, T])
    agregar('urgente', 'se-vende-ya', ['🚨 SE VENDE YA', fijo(NV), fijo(A), fijo(P), mat])
    agregar('urgente', 'hoy', ['¡HOY! 📣', fijo(N), fijo(A), fijo(`A ${P}`), '¡EL PRIMERO QUE LLEGUE SE LO LLEVA!'], '📞')
  }
  agregar('contado', 'contado', ['💵 DE CONTADO', fijo(NV), fijo(A), conP((p) => p), M, '| SIN FINANCIAMIENTO 🚫'])
  agregar('contado', 'al-contado', ['💵', fijo(N), fijo(A), conP((p) => `${p} AL CONTADO`), M, T])
  agregar('contado', 'efectivo-tarjeta', ['💳 EFECTIVO O TARJETA:', fijo(N), fijo(A), conP((p) => p), M], '📞')
  agregar('confianza', 'traspaso', ['✅', fijo(NV), fijo(A), conP((p) => p), v.matricula ? 'PAPELES AL DÍA 📄' : '', 'LISTO PARA TRASPASO'])
  if (v.matricula) agregar('confianza', 'matricula', ['📄 MATRÍCULA', fijo(matriculaCorta(v)), '✅', fijo(N), fijo(A), conP((p) => p), v.ceroMultas ? 'CERO MULTAS' : ''])
  if (v.ceroMultas) agregar('confianza', 'cero-multas', ['✅ CERO MULTAS', fijo(NV), fijo(A), conP((p) => p), M, mat])
  if (v.matricula) agregar('confianza', 'todo-al-dia', ['✅ TODO AL DÍA', fijo(N), fijo(A), conP((p) => p), prueba, v.ceroMultas ? 'CERO MULTAS' : ''], '💬')
  if (ofrece(c, /mec[aá]nico/i)) agregar('confianza', 'mecanico', ['🔧 TRAE TU MECÁNICO', fijo(N), fijo(A), conP((p) => p), M, '| SIN COMPROMISO'], '💬')
  agregar('equipo', 'full-equipo', ['🔥', fijo(NV), fijo(A), M, conP((p) => p), v.fullEquipo ? 'FULL EQUIPO' : '', eq ? '/ ' + eq : '', '🚗'])
  agregar('equipo', 'equipado', ['⭐', fijo(N), fijo(A), conP((p) => p), eq || (v.fullEquipo ? 'FULL EQUIPO' : T), entrega ? '| ENTREGA INMEDIATA 🔑' : ''])
  if (v.fullEquipo) agregar('equipo', 'full', ['⭐ FULL EQUIPO', fijo(N), fijo(A), conP((p) => p), M, T, eq])
  if (v.equipamiento.length >= 3) agregar('equipo', 'con-todo', ['🛠️', fijo(N), fijo(A), conP((p) => p), 'CON', equipoTitulo(v, 3)], '📞')
  agregar('pregunta', 'buscas', [`¿BUSCAS ${carro === 'MOTO' ? 'UNA' : 'UN'} ${carro} CONFIABLE? 👀`, fijo(N), fijo(A), conP((p) => p), M])
  agregar('pregunta', 'primer-carro', [carro === 'MOTO' ? '¿TU PRIMERA MOTO? 🏍️' : '¿TU PRIMER CARRO? 🚗', fijo(N), fijo(A), conP((p) => p), T, prueba])
  if (v.recibeCambio) agregar('pregunta', 'cambias', ['¿QUIERES CAMBIAR DE CARRO? 🔄', fijo(N), fijo(A), conP((p) => p), 'RECIBO EL TUYO'], '💬')
  agregar('directo', 'directo', [icono(v), fijo(N), fijo(A), M, T, conP((p) => p), v.matricula ? '| MATRÍCULA AL DÍA' : '', v.negociable ? '| NEGOCIABLE ✅' : '| PRECIO FIJO 🔒'])
  agregar('directo', 'ficha', [fijo([NV, A, M, T].filter(Boolean).join(' · ')), conP((p) => `· ${p}`), km && `· ${km}`])
  agregar('directo', 'precio-primero', [conP((p) => `${p} |`), fijo(N), fijo(A), M, T, v.matricula ? `| ${matriculaCorta(v)}` : ''])
  agregar('directo', 'precio-trato', [fijo(N), fijo(A), conP((p) => p), nego, M], '📞')
  for (const [i, e] of propias(v).entries()) agregar('destacado', `etiqueta-${i}`, [`🏷️ ${mayus(e)}`, fijo(N), fijo(A), conP((p) => p), M])
  // Títulos que solo aparecen cuando el dato que los sostiene existe (nada se inventa)
  if (v.kilometraje && +v.kilometraje < 150000) agregar('destacado', 'kilometraje', ['✅', fijo(N), fijo(A), fijo(`SOLO ${miles(v.kilometraje)} KM 🛣️`), conP((p) => p), mat])
  if (/único dueño/i.test(v.notas)) agregar('destacado', 'unico-dueno', ['👤 ÚNICO DUEÑO', fijo(NV), fijo(A), conP((p) => p), M, mat, '💯'])
  if (v.aTodaPrueba) agregar('destacado', 'toda-prueba', ['💯 A TODA PRUEBA', fijo(N), fijo(A), conP((p) => p), M, T], '💬')
  if (/suv|jeep|camioneta|pickup/i.test(v.carroceria) || /4x4/i.test(v.traccion)) agregar('destacado', 'familia', ['🚙', fijo(N), fijo(A), conP((p) => p), v.traccion ? mayus(v.traccion) : '', 'IDEAL PARA LA FAMILIA Y EL CAMPO ✅', M, T])
  // Títulos con las ventajas reales del vehículo (de la más fuerte a la menos): más comerciales y nunca inventados
  const vs = ventajas(c).map((x) => x.titulo)
  const [v1, v2, v3] = vs
  const ESTE = carro === 'MOTO' ? 'ESTA' : 'ESTE'
  if (vs.length >= 2) {
    agregar('ventajas', 'ventajas-check', [fijo(N), fijo(A), conP((p) => p), `✅ ${v1}`, `✅ ${v2}`, v3 && `✅ ${v3}`])
    agregar('ventajas', 'ventajas-barra', [fijo(N), fijo(A), `| ${v1}`, `| ${v2}`, conP((p) => `| ${p}`)], '📞')
  }
  if (vs.length) {
    agregar('ventajas', 'ventajas-mas', [icono(v), fijo(NV), fijo(A), conP((p) => `· ${p}`), `· ${vs.slice(0, 3).join(' + ')}`])
    agregar('ventajas', 'ventajas-estrella', ['⭐', fijo(N), fijo(A), conP((p) => p), `⭐ ${v1}`, v2 && `⭐ ${v2}`], '💬')
  }
  agregar('atencion', 'mira-este', [fijo(`👀 ¡MIRA ${ESTE} ${N}${A ? ` ${A}` : ''}!`), conP((p) => `POR ${p}`), v1, v2])
  agregar('atencion', 'atencion', ['🚨 ATENCIÓN 🚨', fijo(N), fijo(A), conP((p) => `A ${p}`), v1, v2])
  agregar('atencion', 'imperdible', ['🔥 IMPERDIBLE 🔥', fijo(NV), fijo(A), conP((p) => p), v1 && `| ${v1}`], '📞')
  agregar('atencion', 'joyita', ['💎 JOYITA', fijo(N), fijo(A), conP((p) => p), v1, '💎'], '💬')
  if (v.aTodaPrueba || v.matricula) {
    agregar('listo', 'listo-rodar', ['🔑 LISTO PARA RODAR', fijo(N), fijo(A), conP((p) => p), prueba, v.matricula ? 'PAPELES AL DÍA' : ''])
    agregar('listo', 'subete', [carro === 'MOTO' ? '🏍️ SÚBETE Y RUEDA' : '🚗 SÚBETE Y MANEJA', fijo(N), fijo(A), conP((p) => p), mat, prueba])
    agregar('listo', 'listo-viajar', ['🛣️ LISTO PARA VIAJAR', fijo(NV), fijo(A), conP((p) => p), prueba || T], '💬')
  }
  if (P) {
    agregar('precio', 'precio-grande', [fijo(`💲${P}💲`), fijo(N), fijo(A), v1, M])
    agregar('precio', 'por-solo', [fijo(`POR SOLO ${P}`), '➡️', fijo(NV), fijo(A), v1], '📞')
    agregar('precio', 'precio-trato-ventaja', [fijo(`${P} ${v.negociable ? 'NEGOCIABLE' : 'PRECIO FIJO'}`), fijo(`| ${N}`), fijo(A), vs.find((x) => x !== 'NEGOCIABLE'), '🤝'])
    if (ANT) agregar('precio', 'precio-ahora', [fijo(`AHORA ${P}`), fijo(`(ANTES ${ANT})`), '🔻', fijo(N), fijo(A), v1 !== vs.find((x) => x.startsWith('REBAJADO')) ? v1 : v2])
  }
  if (A) {
    agregar('anio', 'anio-modelo', [fijo(`${A} ${NV}`), conP((p) => `· ${p}`), M, T, v1])
    agregar('anio', 'modelo-anio', [fijo(`MODELO ${A}:`), fijo(N), conP((p) => p), v1, v2], '📞')
    if (km) agregar('anio', 'anio-km', [fijo(`${A} · ${N} · ${km}`), conP((p) => `· ${p}`), T, v.matricula ? '· PAPELES AL DÍA' : ''])
  }
  const uso = carro === 'MOTO' ? 'MOVERTE POR LA CIUDAD'
    : /camioneta|pickup/i.test(v.carroceria) || /4x4/i.test(v.traccion) ? 'EL TRABAJO Y EL CAMPO'
      : /suv|jeep|van|minivan|familiar/i.test(v.carroceria) ? 'LA FAMILIA'
        : /hatchback/i.test(v.carroceria) ? 'LA CIUDAD'
          : /sed[aá]n/i.test(v.carroceria) ? 'LA FAMILIA Y LA CIUDAD' : 'TU DÍA A DÍA'
  agregar('ideal', 'ideal-para', [`👌 IDEAL PARA ${uso}`, fijo(N), fijo(A), conP((p) => p), v1])
  agregar('ideal', 'perfecto-para', [`${icono(v)} PERFECTO PARA ${uso}:`, fijo(N), fijo(A), conP((p) => p), v2 ?? v1], '💬')
  agregar('ideal', 'ideal-primero', [carro === 'MOTO' ? '✅ IDEAL COMO PRIMERA MOTO' : '✅ IDEAL COMO PRIMER CARRO', fijo(N), fijo(A), conP((p) => p), v1], '📞')
  agregar('emocion', 'estrena', [carro === 'MOTO' ? '✨ ESTRENA MOTO' : '✨ ESTRENA CARRO', fijo(N), fijo(A), conP((p) => p), v1])
  agregar('emocion', 'cumple-sueno', ['🎉 CUMPLE TU SUEÑO:', fijo(N), fijo(A), conP((p) => p), v1], '📞')
  agregar('emocion', 'date-gusto', ['😍 DATE EL GUSTO', fijo(NV), fijo(A), conP((p) => p), v1, v2])
  agregar('emocion', 'hazlo-tuyo', ['🔑 HAZLO TUYO HOY', fijo(N), fijo(A), conP((p) => `POR ${p}`), v1], '💬')
  const telefono = tel(c)
  const nombres = Object.fromEntries(GRUPOS_TITULO.map((g) => [g.id, g.nombre]))
  const salida: (Variante & { grupo: string })[] = lista
    .map(([grupo, id, partes, icono]) => ({ id, grupo, nombre: nombres[grupo] ?? grupo, texto: armarTitulo(partes, telefono, icono) }))
    // Red de seguridad: ningún título puede afirmar lo que las etiquetas niegan
    .filter((x) => !contradice(v, x.texto))
    .filter((x, i, arr) => arr.findIndex((y) => y.texto === x.texto) === i)
  for (const [id, motivo] of recomendar(c, salida)) salida.find((x) => x.id === id)!.recomendado = motivo
  return salida
}

const EMOJI = /\p{Extended_Pictographic}/gu
/** Palabras con que cada ventaja puede aparecer en un título (p. ej., los papeles también como «MATRÍCULA» o «AL DÍA»). */
const DICHO: Record<string, RegExp> = { 'PAPELES AL DÍA': /PAPELES AL DÍA|MATRÍCULA|AL DÍA \d{4}/, 'RECIBO TU AUTO O MOTO': /RECIBO|CAMBIO|PARTE DE PAGO/ }

/**
 * Elige los títulos más comerciales para ESTE vehículo y dice por qué: los que nombran sus ventajas más fuertes, con un
 * largo que se lee entero en Marketplace y pocos emojis. Uno por tipo, para que el vendedor tenga de dónde elegir.
 */
function recomendar(c: Contexto, ts: Variante[]): [string, string][] {
  const vs = ventajas(c)
  const puntos = (t: Variante) => {
    const texto = t.texto.toLocaleUpperCase('es')
    const dichas = vs.filter((x) => (DICHO[x.titulo] ?? new RegExp(x.titulo.replace(/[$.+*?()[\]{}|\\^/]/g, '\\$&'))).test(texto))
    let s = dichas.reduce((n, x) => n + Math.max(6 - vs.indexOf(x), 1), 0)
    if (bajoDePrecio(c.v) && texto.includes(`$${miles(c.v.precioAnterior)}`)) s += 6
    const largo = [...t.texto].length, emojis = t.texto.match(EMOJI)?.length ?? 0
    // Marketplace corta el título en la cuadrícula del celular: el modelo debe leerse en los primeros ~40 caracteres
    const nombre = mayus(nombreVehiculo(c.v, false))
    const dondeNombre = nombre ? [...texto.slice(0, Math.max(0, texto.indexOf(nombre)))].length : 0
    if (nombre && texto.includes(nombre)) s += dondeNombre <= 25 ? 2 : dondeNombre <= 40 ? 0 : -3
    if (largo >= 60 && largo <= LIMITE_TITULO) s += 2
    else if (largo < 45) s -= 2
    if (emojis >= 2 && emojis <= 4) s += 1
    else if (emojis > 5) s -= 2
    const motivos = [...(bajoDePrecio(c.v) && texto.includes(`$${miles(c.v.precioAnterior)}`) ? ['el antes y el ahora del precio'] : []), ...dichas.map((x) => x.motivo)]
    return { s, motivo: motivos.length ? `Destaca ${motivos.slice(0, 2).join(' y ')}` : 'Claro y completo' }
  }
  const tieneP = +c.v.precio > 0
  const candidatos = ts.map((t, i) => ({ t, i, ...puntos(t) })).filter((x) => !tieneP || x.t.texto.includes(precioTitulo(c.v)))
  // Uno por tipo y, a igual calidad, con ventajas distintas: así los recomendados no dicen todos lo mismo
  const grupos = new Set<string>(), vecesMotivo = new Map<string, number>(), elegidos: [string, string][] = []
  while (elegidos.length < CANTIDAD_RECOMENDADOS) {
    let mejor: (typeof candidatos)[number] | undefined, nota = -Infinity
    for (const x of candidatos) {
      if (grupos.has(x.t.grupo ?? '')) continue
      const n = x.s - 3 * (vecesMotivo.get(x.motivo) ?? 0)
      if (n > nota || (n === nota && mejor && x.i < mejor.i)) { mejor = x; nota = n }
    }
    if (!mejor) break
    grupos.add(mejor.t.grupo ?? '')
    vecesMotivo.set(mejor.motivo, (vecesMotivo.get(mejor.motivo) ?? 0) + 1)
    elegidos.push([mejor.t.id, mejor.motivo])
  }
  return elegidos
}

// ---------- descripciones ----------
function detalles(v: Vehiculo, prefijo = '✅'): string[] {
  const notas = notasCoherentes(v)
  return bloque(
    nombreVehiculo(v) && `${prefijo} Marca/Modelo: ${limpiar(`${nombreVehiculo(v)} ${motorL(v)}`)}`,
    v.anio && `${prefijo} Año: ${v.anio}${v.procedencia ? ` (Procedencia ${v.procedencia})` : ''}`,
    // El cilindraje ya va en «Marca/Modelo»: la línea de motor solo se agrega si aporta el combustible
    v.combustible && `${prefijo} Motor: ${limpiar(`${motorL(v)} ${v.combustible}`)}`,
    v.transmision && `${prefijo} Transmisión: ${v.transmision}`,
    v.traccion && `${prefijo} Tracción: ${v.traccion}`,
    v.kilometraje && `${prefijo} Kilometraje: ${miles(v.kilometraje)} km`,
    v.carroceria && `${prefijo} Tipo: ${v.carroceria}${v.puertas ? ` de ${v.puertas} puertas` : ''}`,
    !v.carroceria && v.puertas && `${prefijo} Puertas: ${v.puertas}`,
    v.color && `${prefijo} Color: ${v.color}`,
    v.matricula && `${prefijo} Matrícula: ${v.matricula}${v.ceroMultas ? ' (Cero multas)' : ''}`,
    !v.matricula && v.ceroMultas && `${prefijo} Cero multas`,
    v.equipamiento.length > 0 && `${prefijo} Equipamiento: ${v.equipamiento.join(', ')}.`,
    notas && `${prefijo} Estado: ${notas}.`,
    v.aTodaPrueba && `${prefijo} Mecánica: A toda prueba.`,
  )
}

function precioLinea(v: Vehiculo): string | false {
  if (!v.precio) return false
  const antes = v.precioAnterior && +v.precioAnterior > +v.precio ? ` (antes $${miles(v.precioAnterior)})` : ''
  return `💲 Precio: $${miles(v.precio)}${antes}${sufijoPrecio(v, ' — negociable')}`
}

export function descripciones(c: Contexto): Variante[] {
  const v = c.v
  const nombre = c.perfil.nombre.trim()
  const NOMBRE = mayus(nombre)
  const telefono = tel(c)
  const horario = c.perfil.horario.trim()
  const ben = activos(c)
  const vehiculo = nombreVehiculo(v) || 'vehículo'
  const equipo = v.equipamiento.slice(0, 2).map(minusculaInicial) // «pantalla Android», no «pantalla android»

  const completa = lineas(
    `${v.recibeCambio ? '¡Se vende o se cambia!' : '¡Se vende!'} ${capitalizar(vehiculo)}${v.anio ? ` ${v.anio}` : ''} en excelente estado${equipo.length ? `, con ${equipo.join(' y ')}` : ''}. Ideal para ${idealPara(v)}${v.matricula ? ', con toda la documentación en regla' : ''}.`,
    '',
    '💎 DETALLES DEL VEHÍCULO:',
    ...detalles(v),
    '',
    ben.length > 0 && '🤝 BENEFICIOS EXCLUSIVOS:',
    ...ben.map((b) => `✅ ${b}`),
    ben.length > 0 && '',
    precioLinea(v),
    ...pagos(v),
    '',
    `📍 UBICACIÓN: ${ubic(c)}`,
    horario && `⏰ HORARIO: ${horario}`,
    `👨‍💼 ASESOR: ${NOMBRE}`,
    `📲 ${telefono}`,
  )

  const contactoPrimero = lineas(
    `📍 NORTE DE QUITO | ${NOMBRE} 👨‍💼`,
    '',
    '¡EL MEJOR PRECIO LO CONSIGUES AQUÍ! ‼️✅',
    ...ben.map((b) => `✅ ${mayus(b)}`),
    '',
    `${icono(v)} ${mayus(limpiar(`${vehiculo} ${motorL(v)} ${v.anio}`))}`,
    ...detalles(v, '▪️').slice(1),
    '',
    ...pagos(v).map(mayus),
    '',
    `👨‍💼 ${nombre}: Vendedor Autorizado 💯`,
    horario && `⏰ Horario de atención: ${horario}.`,
    `📍 Ubicación: ${ubic(c)}.`,
    `¡No olvides pedir tu cita a nombre de ${NOMBRE} al llegar!`,
    `📲 ${telefono}`,
  )

  const descuento = lineas(
    `📍 ${ubic(c)}`,
    '',
    v.negociable ? 'TODOS LOS PRECIOS NEGOCIABLES ‼️✅' : 'PRECIO FIJO, SIN SORPRESAS ‼️✅',
    '',
    `✅ ${limpiar(`${capitalizar(vehiculo)} ${v.transmision === 'Manual' ? 'T/M' : v.transmision === 'Automática' ? 'A/T' : ''} ${v.equipamiento.includes('Aire acondicionado') ? 'A/A' : ''} ${v.anio}`)}${v.procedencia ? ` — ${v.procedencia}` : ''}`,
    v.matricula && `✅ Matrícula ${mayus(v.matricula)}${v.ceroMultas ? ' | Cero multas ✅' : ''}`,
    v.equipamiento.length > 0 && `✅ ${v.equipamiento.slice(0, 4).join(' | ')}`,
    (v.motor || v.kilometraje) && `✅ ${limpiar([v.motor && `Motor ${motorL(v)}`, v.kilometraje && `${miles(v.kilometraje)} km`].filter(Boolean).join(' | '))}`,
    '',
    ...ben.map((b) => `✅ ${b}`),
    '',
    ...pagos(v),
    '',
    `👨‍💼 ${nombre} — Vendedor Autorizado 💯✅`,
    `📲 ${telefono}`,
  )

  const corta = lineas(
    `UBICACIÓN: ${mayus(ubic(c))} 📌`,
    '',
    horario && `ATENDEMOS ${mayus(horario)} 🕣`,
    horario && '',
    `${mayus(limpiar(`${vehiculo} ${v.anio}`))}${v.matricula ? ' PAPELES AL DÍA' : ''} 💯✅`,
    '',
    ...pagos(v).map(mayus),
    '',
    `SOY ${NOMBRE}. 📲 ${telefono}`,
  )

  const ficha = lineas(
    `🚘 FICHA DEL VEHÍCULO — ${mayus(limpiar(`${vehiculo} ${v.anio}`))}`,
    '',
    ...detalles(v, '🔹'),
    '',
    precioLinea(v),
    ben.length > 0 && '',
    ben.length > 0 && '📌 CONDICIONES:',
    ...ben.slice(0, 5).map((b) => `• ${b}`),
    '',
    ...pagos(v),
    '',
    `📍 ${ubic(c)}`,
    `📲 ${nombre}: ${telefono}`,
  )

  const conversacional = lineas(
    `Hola 👋 Te presento este ${capitalizar(vehiculo)}${v.anio ? ` ${v.anio}` : ''}${v.color ? ` color ${v.color.toLowerCase()}` : ''}.`,
    `${v.aTodaPrueba ? 'Está a toda prueba y ' : ''}${v.matricula ? v.aTodaPrueba ? 'tiene los papeles al día' : 'Tiene los papeles al día' : v.aTodaPrueba ? 'está listo para usar' : 'Está listo para usar'}${equipo.length ? `; además viene con ${equipo.join(' y ')}` : ''}.`,
    v.negociable ? 'El precio es conversable en el patio 🤝.' : 'El precio es fijo.',
    '',
    ...pagos(v),
    '',
    `📍 Estamos en ${ubic(c)}.`,
    `${nombre} — Vendedor Autorizado 💯`,
    `Escríbeme o llámame al 📲 ${telefono} y agenda tu cita.`,
  )

  const resumenCorto = detalles(v, '✔️').slice(1, 6)

  const oportunidad = lineas(
    '🔥 ¡OPORTUNIDAD ÚNICA! 🔥',
    `${mayus(limpiar(`${vehiculo} ${motorL(v)} ${v.anio}`))}${v.matricula ? ' — PAPELES AL DÍA' : ''}`,
    v.precio && `💲 SOLO $${miles(v.precio)}${sufijoPrecio(v, ' (negociable)')}`,
    '',
    ...resumenCorto,
    '',
    ...ben.slice(0, 3).map((b) => `✅ ${b}`),
    '',
    ...pagos(v),
    '',
    `📍 ${ubic(c)}`,
    `👉 Escríbeme antes de que se vaya. ${nombre}, Vendedor Autorizado 💯 📲 ${telefono}`,
  )

  const fichaEmoji = lineas(
    `${icono(v)} ${mayus(vehiculo)}`,
    '',
    ...bloque(
    v.anio && `📅 Año: ${v.anio}`,
    v.motor && `⚙️ Motor: ${limpiar(`${motorL(v)} ${v.combustible}`)}`,
    v.transmision && `🕹️ Transmisión: ${v.transmision}`,
    !v.motor && v.combustible && `⛽ Combustible: ${v.combustible}`,
    v.traccion && `🧭 Tracción: ${v.traccion}`,
    v.kilometraje && `🛣️ Kilometraje: ${miles(v.kilometraje)} km`,
    v.carroceria && `🚙 Tipo: ${v.carroceria}`,
    v.puertas && `🚪 Puertas: ${v.puertas}`,
    v.color && `🎨 Color: ${v.color}`,
    v.procedencia && `🌎 Procedencia: ${v.procedencia}`,
    v.matricula && `📄 Matrícula: ${v.matricula}${v.ceroMultas ? ' · cero multas' : ''}`,
    v.equipamiento.length > 0 && `⭐ Equipamiento: ${v.equipamiento.join(', ')}`,
    notasCoherentes(v) && `📝 Estado: ${notasCoherentes(v)}`,
    ),
    '',
    v.precio && `💰 Precio: $${miles(v.precio)}${sufijoPrecio(v, ' · negociable')}`,
    ...pagos(v),
    '',
    `📍 ${ubic(c)}`,
    `📲 ${nombre}: ${telefono}`,
  )

  const pregunta = lineas(
    `¿Buscas ${v.carroceria ? `un ${v.carroceria.toLowerCase()}` : 'un carro'} confiable${v.matricula ? ' y con papeles al día' : ''}? 👀`,
    `Te presento el ${capitalizar(vehiculo)}${v.anio ? ` ${v.anio}` : ''} ✅`,
    '',
    ...detalles(v, '👉').slice(1, 7),
    '',
    ...ben.slice(0, 3).map((b) => `🤝 ${b}`),
    '',
    ...pagos(v),
    '',
    `📍 ${ubic(c)} · ${nombre}, Vendedor Autorizado 💯`,
    `📲 Escríbeme al ${telefono} y agenda tu cita.`,
  )

  const cambio = lineas(
    v.recibeCambio ? '🔄 VENDO O CAMBIO 🔄' : `${icono(v)} EN VENTA ${icono(v)}`,
    `${mayus(limpiar(`${vehiculo} ${v.anio}`))}`,
    '',
    v.recibeCambio && '¿Tienes un auto o moto? ¡Tráelo! 🚗🏍️',
    v.recibeCambio && '',
    ...resumenCorto,
    '',
    ofrece(c, /mec[aá]nico/i) && '✅ Trae a tu mecánico de confianza',
    v.negociable ? '✅ Precio conversable en el patio' : '🔒 Precio fijo',
    '',
    ...pagos(v),
    '',
    `📍 ${ubic(c)}`,
    `📲 ${telefono} — ${nombre}`,
  )

  const minima = lineas(
    limpiar([capitalizar(vehiculo), v.anio, motorL(v), v.transmision, v.matricula].filter(Boolean).join(' · ')),
    v.precio && `💲 $${miles(v.precio)}${sufijoPrecio(v, ' negociable')}`,
    ...pagos(v),
    `📍 ${ubic(c)}`,
    `📲 ${telefono} · ${nombre}`,
  )

  const confianza = lineas(
    `✅ ${mayus(limpiar(`${vehiculo} ${v.anio}`))} — COMPRA CON TRANQUILIDAD`,
    '',
    ofrece(c, /mec[aá]nico/i) && '🔍 Puedes traer a tu mecánico de confianza y revisarlo sin compromiso.',
    v.matricula && `📑 ${v.matricula}${v.ceroMultas ? ', cero multas' : ''}: listo para traspaso.`,
    ben.some((b) => /notar/i.test(b)) && '🖋️ Escritura directa en notaría.',
    ben.some((b) => /garant/i.test(b)) && '🛡️ Garantía incluida.',
    '',
    ...detalles(v, '▫️').slice(1, 8),
    '',
    ...pagos(v),
    '',
    `📍 ${ubic(c)}`,
    horario && `⏰ ${horario}`,
    `📲 ${telefono} · ${nombre}, Vendedor Autorizado 💯`,
  )

  // Precio rebajado: plantilla propia que lo anuncia arriba (solo si el precio de verdad bajó)
  const rebaja = bajoDePrecio(v) && lineas(
    '🔻 ¡BAJÓ DE PRECIO! 🔻',
    `${mayus(limpiar(`${vehiculo} ${motorL(v)} ${v.anio}`))}`,
    `❌ Antes: $${miles(v.precioAnterior)}`,
    `✅ AHORA: $${miles(v.precio)}${sufijoPrecio(v, ' (negociable)')}`,
    `🤑 Te ahorras $${miles(String(+v.precioAnterior - +v.precio))}`,
    '',
    ...detalles(v, '✔️').slice(1, 7),
    '',
    ...ben.slice(0, 3).map((b) => `✅ ${b}`),
    '',
    ...pagos(v),
    '',
    `📍 ${ubic(c)}`,
    `👉 Aprovecha el nuevo precio. ${nombre}, Vendedor Autorizado 💯 📲 ${telefono}`,
  )

  return [
    ...(rebaja ? [{ id: 'rebaja', nombre: '¡Bajó de precio!', texto: rebaja }] : []),
    { id: 'completa', nombre: 'Completa: detalles + beneficios', texto: completa },
    { id: 'contacto-primero', nombre: 'Contacto primero (mayúsculas)', texto: contactoPrimero },
    { id: 'descuento', nombre: v.negociable ? 'Precio negociable' : 'Precio fijo', texto: descuento },
    { id: 'corta', nombre: 'Corta y directa', texto: corta },
    { id: 'ficha', nombre: 'Ficha técnica', texto: ficha },
    { id: 'conversacional', nombre: 'Conversacional', texto: conversacional },
    { id: 'oportunidad', nombre: 'Oportunidad única', texto: oportunidad },
    { id: 'ficha-emoji', nombre: 'Ficha con emojis', texto: fichaEmoji },
    { id: 'pregunta', nombre: '¿Buscas…? (pregunta)', texto: pregunta },
    { id: 'cambio', nombre: v.recibeCambio ? 'Vendo o cambio' : 'En venta', texto: cambio },
    { id: 'confianza', nombre: 'Compra con confianza', texto: confianza },
    { id: 'minima', nombre: 'Mínima (para repostear)', texto: minima },
  ].map((d) => {
    // Ninguna etiqueta vigente puede faltar: las que la plantilla no menciona van justo antes de las formas de pago
    // Igual con el precio y los datos del vehículo (las plantillas cortas solo suman el precio)
    const minus = d.texto.toLocaleLowerCase('es')
    const datos = d.id === 'corta' || d.id === 'minima' ? [] : [...detalles(v, '▫️'), v.combustible && !v.motor ? `▫️ Combustible: ${v.combustible}` : '']
      .filter((l): l is string => !!l && !l.split(': ').slice(1).join(': ').split(/(?: \(| de (?=\d+ puertas)|, )/).map((x) => x.replace(/[).]+$/, '').trim().toLocaleLowerCase('es')).every((x) => minus.includes(x)))
    const precio = precioLinea(v)
    const faltaPrecio = precio && (!d.texto.includes(`$${miles(v.precio)}`) || (precio.includes('(antes') && !['minima', 'corta', 'rebaja'].includes(d.id)))
    const cuerpo = faltaPrecio && d.texto.includes(`$${miles(v.precio)}`) ? d.texto.split('\n').map((l) => (l.includes(`$${miles(v.precio)}`) && !l.includes('antes') ? precio : l)).join('\n') : d.texto
    const precioExtra = faltaPrecio && cuerpo === d.texto && !d.texto.includes('(antes') ? [precio as string] : []
    const etiq = faltanEn(v, [cuerpo, ...datos, ...precioExtra].join('\n'))
    if (!datos.length && !precioExtra.length && !etiq.length) return { ...d, texto: cuerpo }
    // Lo que falta va en bloques propios separados por una línea en blanco: nunca pegado al precio ni a las formas de pago
    const ls = cuerpo.split('\n')
    let i = ls.findIndex((l) => l.startsWith('💵'))
    if (v.precio && i > 0 && ls[i - 1].includes(`$${miles(v.precio)}`)) i--
    const bloques = [datos, etiq].filter((g) => g.length).flatMap((g) => [...g, ''])
    return { ...d, texto: [...ls.slice(0, i), '', ...bloques, ...precioExtra, ...ls.slice(i)].join('\n') }
  }).map((d) => ({ ...d, texto: `${telefono ? `📲 ${nombre}: ${telefono}\n\n` : ''}${d.texto}`.replace(/\n{3,}/g, '\n\n').trim() }))
}

/** Texto vigente de una variante: el generado o, si se retocó, el retoque con los cambios de datos ya aplicados. */
export function textoVigente(v: Vehiculo, tipo: 't' | 'd', x: Variante | undefined, s: Seleccion): string {
  const r = x && s.retoques[`${tipo}:${x.id}`]
  if (!x || !r) return x?.texto ?? ''
  const t = aplicarCambios(r, x.texto)
  if (tipo === 't') return contradice(v, t) && !contradice(v, r.texto) ? x.texto : t
  // Una línea retocada tampoco puede contradecir las etiquetas vigentes
  return t === r.texto ? t : t.split('\n').filter((l) => !contradice(v, l)).join('\n')
}

/** Título y descripción elegidos, siempre con los datos, el perfil y los ajustes actuales. */
export function publicacionVigente(c: Contexto, s: Seleccion): { titulo: string; descripcion: string } {
  const ts = titulos(c), ds = descripciones(c)
  return {
    titulo: textoVigente(c.v, 't', ts.find((x) => x.id === s.tituloId) ?? ts[0], s),
    descripcion: textoVigente(c.v, 'd', ds.find((x) => x.id === s.descId) ?? ds[0], s),
  }
}

/** Comentarios y respuestas rápidas para la publicación («¿Sigue disponible?», precio, cambio, cita…). */
export function comentarios(c: Contexto): Variante[] {
  const v = c.v
  const nombre = c.perfil.nombre.trim()
  const telefono = tel(c)
  const vehiculo = capitalizar(nombreVehiculo(v)) || 'vehículo'
  const horario = c.perfil.horario.trim()
  const lista: (Variante | false)[] = [
    { id: 'disponible', nombre: 'Sigue disponible', texto: `✅ ¡Sigue disponible! Escríbeme al 📲 ${telefono} y te envío más fotos y detalles del ${vehiculo}.` },
    { id: 'cita', nombre: 'Agendar cita', texto: `Hola 👋 Sí, el ${vehiculo} está disponible. ¿Te gustaría agendar una cita para verlo? Estamos en ${ubic(c)} 📍. Pide la cita a nombre de ${nombre}.` },
    { id: 'precio', nombre: 'Sobre el precio', texto: `💬 ${bajoDePrecio(v) ? `¡Bajó de precio! Antes $${miles(v.precioAnterior)}, ahora $${miles(v.precio)}, y ${v.negociable ? 'aún es conversable en el patio 🤝' : 'es precio fijo 🔒'}` : `El precio${v.precio ? ` de $${miles(v.precio)}` : ''} ${v.negociable ? 'es conversable en el patio 🤝' : 'es fijo 🔒'}`}${conDeuda(v) ? `, considerando los ${dinero(+v.deuda)} pendientes de matrícula` : ''}. Escríbeme al 📲 ${telefono} y lo vemos.` },
    v.recibeCambio && { id: 'cambio', nombre: 'Recibo cambio', texto: `🔄 Sí recibimos tu auto o moto como parte de pago (la diferencia es de contado: efectivo o tarjeta). Mándame fotos y el año de tu vehículo al 📲 ${telefono}.` },
    { id: 'pagos', nombre: '¿Dan financiamiento?', texto: `🚫 No damos financiamiento. 💵 La venta es solo de contado: efectivo o tarjeta${v.recibeCambio ? ', y 🔄 recibimos tu auto o moto como parte de pago' : ''}. Escríbeme al 📲 ${telefono}.` },
    { id: 'papeles', nombre: 'Papeles y mecánico', texto: [v.matricula ? `Tiene la matrícula ${v.matricula.toLowerCase()}${v.ceroMultas ? ' y cero multas' : ''}.` : v.ceroMultas ? 'Tiene cero multas.' : '', ofrece(c, /mec[aá]nico/i) ? 'Puedes traer a tu mecánico de confianza 🔧.' : '', `Escríbeme al 📲 ${telefono} y te paso los detalles.`].filter(Boolean).map((x, i) => (i ? x : `📄 ${x}`)).join(' ') },
    { id: 'destacados', nombre: 'Lo que ofrece', texto: `⭐ ${vehiculo}: ${[...v.equipamiento.slice(0, 4).map(minusculaInicial), ...vigentes(v).map((e) => minusculaInicial(e.nombre))].filter((x, i, a) => a.findIndex((y) => y.toLocaleLowerCase('es') === x.toLocaleLowerCase('es')) === i).join(' · ')}. Escríbeme al 📲 ${telefono}.` },
    { id: 'horario', nombre: 'Horario y ubicación', texto: horario ? `⏰ Atendemos ${horario.charAt(0).toLowerCase() + horario.slice(1)}. Te espero en ${ubic(c)} 📍 — ${nombre}` : `📍 Te espero en ${ubic(c)}. Escríbeme para coordinar la visita 📲 ${telefono} — ${nombre}` },
    { id: 'subir', nombre: 'Para subir la publicación', texto: `⬆️ ${bajoDePrecio(v) ? '¡Nuevo precio!' : '¡Disponible!'} ${limpiar(`${vehiculo} ${v.anio}`)}${v.precio ? ` a $${miles(v.precio)}` : ''} 💯 Escríbeme 📲 ${telefono}` },
  ]
  const mias = (c.respuestas ?? []).filter((r) => r.texto.trim()).map((r) => ({ id: 'propia-' + r.id, nombre: r.nombre.trim() || 'Mi respuesta', texto: rellenarRespuesta(c, r.texto) }))
  return [...(lista.filter(Boolean) as Variante[]), ...mias]
}

/** Campos que se pueden usar en las respuestas propias. */
export const CAMPOS_RESPUESTA = ['vehiculo', 'precio', 'telefono', 'nombre', 'ubicacion', 'horario'] as const

/** Reemplaza {vehiculo}, {precio}, {telefono}, {nombre}, {ubicacion} y {horario} con los datos actuales (sin importar tildes ni mayúsculas). */
export function rellenarRespuesta(c: Contexto, texto: string): string {
  const v = c.v
  const valores: Record<string, string> = {
    vehiculo: limpiar(`${capitalizar(nombreVehiculo(v))} ${v.anio}`) || 'vehículo',
    precio: v.precio ? `$${miles(v.precio)}` : '',
    telefono: tel(c),
    nombre: c.perfil.nombre.trim(),
    ubicacion: ubic(c),
    horario: c.perfil.horario.trim(),
  }
  return texto.replace(/\{\s*(\p{L}+)\s*\}/gu, (m, k: string) => {
    const clave = k.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    return clave in valores ? valores[clave] : m
  }).replace(/[ \t]{2,}/g, ' ').trim()
}

// ---------- feria de vehículos: una publicación general con todos los disponibles ----------
/** Un vehículo de la lista de la feria (sin placa: la publicación es pública). */
export interface ItemFeria { nombre: string; motor: string; anio: string; precio: number; precioAnterior?: number; tipo: 'moto' | 'camioneta' | 'carro'; negociable: boolean }
export interface ContextoFeria { items: ItemFeria[]; perfil: Perfil; beneficios: Beneficio[]; ubicacion?: string; recibeCambio: boolean }
/** Cuántos vehículos se listan en la descripción; los demás se ofrecen en el catálogo completo por WhatsApp. */
export const MAX_FERIA = 30

const ICONO_FERIA = { moto: '🏍️', camioneta: '🛻', carro: '🚗' } as const
const precioFeria = (n: number) => `$${miles(n)}`
/** «Kia Rio 1.4L 2016 ➜ $11.500 (antes $12.500)»: modelo, motor y año, y el precio a la derecha. */
export function lineaFeria(x: ItemFeria, prefijo: string = ICONO_FERIA[x.tipo]): string {
  const motor = x.motor.replace(/\s+L$/i, 'L')
  const antes = (x.precioAnterior ?? 0) > x.precio ? ` (antes ${precioFeria(x.precioAnterior!)})` : ''
  return limpiar(`${prefijo} ${x.nombre} ${motor} ${x.anio} ➜ ${precioFeria(x.precio)}${antes}`)
}

/**
 * Títulos y descripciones de la «Feria de vehículos»: lo mismo que las plantillas de un vehículo (contacto, pagos,
 * ubicación solo por sector, asesor), pero con la lista de los disponibles para que el cliente escriba por el catálogo.
 */
export function feria(c: ContextoFeria): { titulos: Variante[]; descripciones: Variante[] } {
  const items = c.items.filter((x) => x.precio > 0).sort((a, b) => a.precio - b.precio)
  if (!items.length) return { titulos: [], descripciones: [] }
  const telefono = formatearTelefono(c.perfil.telefono, c.perfil.estiloTelefono)
  const nombre = c.perfil.nombre.trim(), NOMBRE = mayus(nombre), horario = c.perfil.horario.trim()
  const ubicacion = c.ubicacion || UBICACION_PREDETERMINADA
  // «Sector El Inca (Norte de Quito)» → «NORTE DE QUITO»; «al norte», «al sur», «en el centro…»
  const zona = mayus(/\(([^)]+)\)/.exec(ubicacion)?.[1] ?? ubicacion)
  const enZona = /^(NORTE|SUR)\b/.test(zona) ? `AL ${zona}` : `EN ${zona}`
  const desde = precioFeria(items[0].precio), hasta = precioFeria(items.at(-1)!.precio)
  const todosNegociables = items.every((x) => x.negociable)
  const hayMotos = items.some((x) => x.tipo === 'moto'), hayCarros = items.some((x) => x.tipo !== 'moto')
  const que = hayMotos && hayCarros ? 'CARROS Y MOTOS' : hayMotos ? 'MOTOS' : 'CARROS'
  // Feria de motos (pedido del dueño: «una feria de carros y una feria de motos»): mismas plantillas, en femenino y con 🏍️
  const motos = hayMotos && !hayCarros
  const V = motos
    ? { feria: 'FERIA DE MOTOS', uno: 'MOTO', varios: 'MOTOS', tu: 'TU MOTO', usados: 'MOTOS USADAS', ic: '🏍️', economicos: 'ECONÓMICAS', los: 'LAS', algunos: 'Algunas de las motos', tuyo: 'la tuya', gama: 'Motos' }
    : { feria: 'FERIA DE VEHÍCULOS', uno: 'VEHÍCULO', varios: 'VEHÍCULOS', tu: 'TU CARRO', usados: 'CARROS USADOS', ic: '🚗', economicos: 'ECONÓMICOS', los: 'LOS', algunos: 'Algunos de los vehículos', tuyo: 'el tuyo', gama: que === 'CARROS' ? 'Vehículos' : capitalizar(que.toLowerCase()) }
  const cuantos = (n: number) => `${n} ${n === 1 ? V.uno : V.varios}`
  // Los mismos beneficios activos que las publicaciones (sin formas de pago: van en su bloque); «negociable» solo si lo son todos
  const ben = beneficiosCoherentes({ ...VEHICULO_VACIO, negociable: todosNegociables, recibeCambio: c.recibeCambio }, c.beneficios)
  const entrega = ben.some((b) => /entrega inmediata/i.test(b))
  const pagosFeria = pagos({ ...VEHICULO_VACIO, recibeCambio: c.recibeCambio })
  const lista = (prefijo?: string, max = MAX_FERIA) => [...items.slice(0, max).map((x) => lineaFeria(x, prefijo)),
    ...(items.length > max ? [`…y ${cuantos(items.length - max).toLowerCase()} más en el catálogo completo.`] : [])]

  const t: [string, string, Parte[], string?][] = [
    ['feria', 'Feria', [fijo(`${V.ic} ${V.feria}`), fijo(enZona), fijo(`🔥 DESDE ${desde}`), todosNegociables && '· TODOS NEGOCIABLES']],
    ['remate', 'Remate', [fijo(`💥 ${que} DE REMATE`), fijo(`DESDE ${desde}`), `📍 ${zona}`, entrega && '· ENTREGA INMEDIATA 🔑'], '📞'],
    ['disponibles', 'Disponibles', [fijo(`🔥 ${cuantos(items.length)} ${items.length === 1 ? 'DISPONIBLE' : 'DISPONIBLES'}`), fijo(`DESDE ${desde}`), '· AL CONTADO 💵', `· ${zona}`]],
    ['llevate', 'Llévate hoy', [fijo(`🔑 ¡LLÉVATE HOY MISMO ${V.tu}!`), fijo(`DESDE ${desde}`), todosNegociables && '· NEGOCIABLES ✅', `📍 ${zona}`], '💬'],
    ['gran-feria', 'Gran feria', [fijo(`📣 GRAN FERIA DE ${V.usados}`), fijo(enZona), fijo(`· DESDE ${desde}`)]],
    ['toda-gama', 'Toda gama', [fijo(`${motos ? V.ic : '🚘'} ${que} DE TODA GAMA`), fijo(`DESDE ${desde}`), entrega && '· ENTREGA INMEDIATA', `📍 ${zona}`], '📞'],
    ['presupuesto', 'Para todo presupuesto', [fijo(items.length > 1 ? `💲 DE ${desde} A ${hasta}` : `💲 ${desde}`), fijo(`${que} PARA TODO PRESUPUESTO`), `📍 ${zona}`]],
  ]
  // Más coloquiales (pedido del dueño: «vende más así»): el sector por su nombre, económicos, oportunidad, de remate
  const sector = mayus((ubicacion.split('(')[0] ?? '').replace(/^\s*sector\s+/i, '').trim()) || zona
  t.push(
    ['sector', 'Feria en el sector', [fijo(`${V.ic} FERIA DE ${que} EN ${sector}`), fijo(`🔥 DESDE ${desde}`), sector !== zona && `· ${zona}`]],
    ['economicos', 'Económicos', [fijo(`💰 ${que} ${V.economicos} A BUEN PRECIO`), fijo(`DESDE ${desde}`), `📍 ${sector}`, todosNegociables && '· NEGOCIABLES'], '📞'],
    ['oportunidad', 'De oportunidad', [fijo('⚡ FERIA DE OPORTUNIDAD ⚡'), fijo(`${cuantos(items.length)} DESDE ${desde}`), `📍 ${sector}`]],
    ['llevate-remate', 'Llévate de remate', [fijo('🔥 ¡LLÉVATE DE REMATE!'), fijo(`${que} DESDE ${desde}`), `📍 ${zona}`, '· AL CONTADO'], '💬'],
  )
  if (items.length >= 5) t.push(['escoger', 'Para escoger', [fijo(`${motos ? V.ic : '🚘'} ¡${items.length} ${que} PARA ESCOGER!`), fijo(`DESDE ${desde}`), `📍 ${sector}`, todosNegociables && '· TODOS NEGOCIABLES']])
  if (c.recibeCambio) t.push(['vendo-cambio', 'Vendo/cambio', [fijo(`🔄 VENDO/CAMBIO · FERIA DE ${que}`), fijo(`DESDE ${desde}`), `📍 ${sector}`], '📞'])
  if (c.recibeCambio) t.push(['cambio', 'Recibo tu vehículo', [fijo(`🔄 ${V.feria}`), fijo(`DESDE ${desde}`), '· RECIBIMOS TU AUTO O MOTO COMO PARTE DE PAGO'], '💬'])
  const titulos = t.map(([id, n, partes, ic]) => ({ id: `feria-${id}`, nombre: n, texto: armarTitulo(partes, telefono, ic) }))

  const pideCatalogo = `📲 ¿Quieres ver el catálogo completo con fotos y precios? Escríbeme directo al WhatsApp y te lo envío: ${telefono}`
  const completa = lineas(
    `${V.ic}🔥 ¡${V.feria} ${enZona}! 🔥${V.ic}`,
    `${V.gama} de toda gama desde ${desde}.${todosNegociables ? ' Todos los precios son negociables.' : ''} ¡Llévate hoy mismo ${V.tuyo}!`,
    '',
    `📋 ESTOS SON ${motos ? 'ALGUNAS DE LAS MOTOS' : 'ALGUNOS DE LOS VEHÍCULOS'} QUE DISPONEMOS AHORA MISMO:`,
    ...lista(),
    '',
    pideCatalogo,
    '',
    ben.length > 0 && '🤝 BENEFICIOS EXCLUSIVOS:',
    ...ben.map((b) => `✅ ${b}`),
    ben.length > 0 && '',
    ...pagosFeria,
    '',
    `📍 UBICACIÓN: ${ubicacion}`,
    horario && `⏰ HORARIO: ${horario}`,
    nombre && `👨‍💼 ASESOR: ${NOMBRE}`,
    `📲 ${telefono}`,
  )
  const remate = lineas(
    `📍 ${zona} | ${NOMBRE || 'VENTA DIRECTA'} 👨‍💼`,
    '',
    `💥 ¡${que} DE REMATE! PRECIOS DESDE ${desde} ‼️✅`,
    ...ben.map((b) => `✅ ${mayus(b)}`),
    '',
    `TENEMOS ${V.varios} COMO ${V.los} SIGUIENTES:`,
    ...lista('▪️'),
    '',
    '👉 Escríbeme al WhatsApp y te envío fotos, precios y el catálogo completo.',
    '',
    ...pagosFeria.map(mayus),
    '',
    nombre && `👨‍💼 ${nombre}: Vendedor Autorizado 💯`,
    horario && `⏰ Horario de atención: ${horario}.`,
    `📍 Ubicación: ${ubicacion}.`,
    `📲 ${telefono}`,
  )
  const corta = lineas(
    `🔥 ${V.feria} · DESDE ${desde} 🔥`,
    '',
    `${V.algunos} disponibles hoy:`,
    ...lista('✅', 12),
    '',
    pideCatalogo,
    ...pagosFeria.slice(0, 1),
    `📍 ${ubicacion}`,
  )
  // Para catálogos grandes (pedido del dueño, 2026-12-20: «a veces sí están muchísimos carros»): unos pocos y «muchísimos
  // más», para que el cliente escriba por el resto. «Más de 20» redondea hacia abajo a la decena (nunca promete de más)
  const masDe = items.length >= 10 ? `MÁS DE ${Math.floor(items.length / 10) * 10}` : String(items.length)
  const muchosMas = `…¡y muchísimos ${motos ? 'más motos' : 'más vehículos'} que puedes encontrar con nosotros! 😱`
  const escribeme = `📲 Escríbeme al WhatsApp y te envío el catálogo completo con fotos y precios: ${telefono}`
  const pie = [ben.length > 0 && '', ...ben.map((b) => `✅ ${b}`), '', `📍 ${ubicacion}`, horario && `⏰ ${horario}`, nombre && `👨‍💼 ${nombre}`, `📲 ${telefono}`]
  const POCOS = 8
  // Repartidos de punta a punta del rango de precios (el más barato y el más caro incluidos), sin repetir
  const repartidos = [...new Set(Array.from({ length: 6 }, (_, k) => Math.round((k * (items.length - 1)) / 5)))].map((k) => items[k])
  const muchos = items.length > POCOS ? [
    { id: 'feria-muchos', nombre: 'Algunos y muchísimos más', texto: lineas(
      `${V.ic}🔥 ¡${V.feria} ${enZona}! 🔥${V.ic}`,
      `${masDe} ${V.varios} DESDE ${desde}${todosNegociables ? ' · TODOS NEGOCIABLES' : ''}`,
      '',
      `👇 ${motos ? 'ALGUNAS' : 'ALGUNOS'} DE ${V.los} MÁS ${V.economicos}:`,
      ...items.slice(0, POCOS).map((x) => lineaFeria(x)),
      muchosMas,
      '',
      escribeme,
      ...pie,
    ) },
    { id: 'feria-variedad', nombre: 'Variedad de precios', texto: lineas(
      `💲 ¡${que} PARA TODO PRESUPUESTO! DE ${desde} A ${hasta} 💲`,
      `Tenemos ${masDe.toLowerCase()} ${V.varios.toLowerCase()} disponibles en ${ubicacion}.`,
      '',
      '👉 Mira algunos ejemplos:',
      ...repartidos.map((x) => lineaFeria(x, '▪️')),
      muchosMas,
      '',
      escribeme,
      ...pie,
    ) },
  ] : []
  const sinLista = lineas(
    `${V.ic} ¡${masDe} ${V.varios} DESDE ${desde}! ${V.ic}`,
    `📍 ${V.feria} ${enZona}${todosNegociables ? ' · Todos los precios son negociables' : ''}.`,
    '',
    `🔥 ${V.gama} de toda gama y para todo presupuesto: de ${desde} a ${hasta}. ¡Llévate hoy mismo ${V.tuyo}!`,
    '',
    `👉 Son tantos que no caben aquí: ${escribeme.replace(/^📲 /, '').replace(/^E/, 'e')}`,
    ...pie,
  )

  return {
    titulos,
    descripciones: [
      { id: 'feria-completa', nombre: 'Feria completa', texto: completa },
      ...muchos,
      { id: 'feria-remate', nombre: 'Remate: contacto primero', texto: remate },
      { id: 'feria-corta', nombre: 'Corta', texto: corta },
      { id: 'feria-sin-lista', nombre: 'Sin lista (solo el contacto)', texto: sinLista },
    // Regla de todas las descripciones (CONTEXTO §6): el teléfono al inicio y al final
    ].map((d) => ({ ...d, texto: `${telefono ? `📲 ${nombre ? `${nombre}: ` : ''}${telefono}\n\n` : ''}${d.texto}`.replace(/\n{3,}/g, '\n\n').trim() })),
  }
}

/** La publicación general es de carros (camionetas incluidas; la de siempre) o de motos: nunca mezcladas. */
export type ClaseFeria = 'carros' | 'motos'
export const CLASES_FERIA: readonly ClaseFeria[] = ['carros', 'motos']
export const deClase = <T extends Pick<ItemFeria, 'tipo'>>(items: T[], clase: ClaseFeria) => items.filter((x) => (x.tipo === 'moto') === (clase === 'motos'))

export type TipoBuscado = 'todos' | ItemFeria['tipo']
export interface PedidoCliente { presupuesto: number; tipo: TipoBuscado; nombre?: string }
/** Hasta cuánto sobre el presupuesto se ofrece «un poco más arriba» (15 %). */
export const HOLGURA_PRESUPUESTO = 0.15
const QUE_BUSCA: Record<TipoBuscado, string> = { todos: 'vehículos', carro: 'carros', camioneta: 'camionetas', moto: 'motos' }

/**
 * Respuesta por WhatsApp a un cliente que escribe con su presupuesto (p. ej., por la feria): los disponibles que le
 * alcanzan (los más cercanos a su presupuesto primero), los que pasan poco y, si no hay ninguno, lo más cercano. Usa la
 * misma línea de la feria y el contacto del perfil; negritas con *asteriscos* (las de WhatsApp).
 */
export function respuestaCliente(c: Omit<ContextoFeria, 'beneficios'>, p: PedidoCliente): { texto: string; dentro: ItemFeria[]; arriba: ItemFeria[]; cercanos: ItemFeria[] } {
  const telefono = formatearTelefono(c.perfil.telefono, c.perfil.estiloTelefono)
  const ubicacion = c.ubicacion || UBICACION_PREDETERMINADA
  const pool = c.items.filter((x) => x.precio > 0 && (p.tipo === 'todos' || x.tipo === p.tipo))
  const tope = p.presupuesto > 0 ? p.presupuesto : Infinity
  const dentro = pool.filter((x) => x.precio <= tope).sort((a, b) => (tope === Infinity ? a.precio - b.precio : b.precio - a.precio)).slice(0, 8)
  const arriba = tope === Infinity ? [] : pool.filter((x) => x.precio > tope && x.precio <= tope * (1 + HOLGURA_PRESUPUESTO)).sort((a, b) => a.precio - b.precio).slice(0, 3)
  const cercanos = dentro.length || arriba.length ? [] : [...pool].sort((a, b) => Math.abs(a.precio - tope) - Math.abs(b.precio - tope)).slice(0, 3)
  const ofrecidos = [...dentro, ...arriba, ...cercanos]
  const que = QUE_BUSCA[p.tipo], monto = tope === Infinity ? '' : `*${precioFeria(tope)}*`
  const nombre = p.nombre?.trim() ? ` ${capitalizar(p.nombre.trim().split(/\s+/)[0].toLowerCase())}` : ''
  const texto = lineas(
    `¡Hola${nombre}! 👋 Gracias por escribirme.`,
    '',
    !pool.length ? `Por ahora no tengo ${que} disponibles, pero me llegan seguido: te aviso apenas entre uno.`
      : dentro.length ? (monto ? `Con un presupuesto de ${monto} tengo estas opciones para ti:` : `Estos son los ${que} que tengo disponibles:`)
        : arriba.length ? `Dentro de ${monto} no tengo ${que} ahora mismo, pero tengo estas opciones muy cerca:` : `Dentro de ${monto} no tengo ${que} ahora mismo. Lo más cercano que tengo:`,
    ...(dentro.length ? dentro : arriba.length ? arriba : cercanos).map((x) => lineaFeria(x)),
    dentro.length > 0 && arriba.length > 0 && '',
    dentro.length > 0 && arriba.length > 0 && 'Un poco más arriba, por si te alcanza:',
    ...(dentro.length ? arriba : []).map((x) => lineaFeria(x)),
    '',
    ofrecidos.length > 0 && ofrecidos.every((x) => x.negociable) && '✅ Todos los precios son negociables.',
    c.recibeCambio && '🔄 También recibimos tu auto o moto como parte de pago.',
    ofrecidos.length > 0 ? '¿Te envío fotos de alguno o agendamos una visita para que lo veas y lo pruebes?' : '¿Qué tipo de vehículo buscas y para cuándo lo necesitas?',
    '',
    `📍 ${ubicacion}`,
    `${c.perfil.nombre.trim() ? `👨‍💼 ${c.perfil.nombre.trim()} · ` : ''}📲 ${telefono}`,
  ).replace(/\n{3,}/g, '\n\n').trim()
  return { texto, dentro, arriba, cercanos }
}
