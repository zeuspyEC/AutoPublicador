// Plantillas de publicación para Facebook Marketplace, basadas en las publicaciones que mejor han funcionado
// (gancho en mayúsculas + datos clave + emojis en el título; detalles, beneficios y contacto en la descripción).
// Cada plantilla omite las líneas cuyos datos no se conocen: nada se inventa.
import { formatearTelefono } from './telefono'
import { aplicarCambios, type Seleccion } from './retoques'
import { beneficiosCoherentes, contradice, faltanEn, notasCoherentes, propias, vigentes } from './etiquetas'
import { TIPO_MOTO, UBICACION_PREDETERMINADA, type Beneficio, type Perfil, type RespuestaPropia, type Vehiculo } from './tipos'

export interface Variante {
  id: string
  nombre: string
  texto: string
  grupo?: string // tipo de título («Remate», «Llévate»…): las variantes se muestran agrupadas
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
const miles = (d: string) => (d ? (+d).toLocaleString('es-EC').replace(/,/g, '.') : '')
/** «83.78» → «83,78»; «1707.17» → «1.707,17» (formato de Ecuador). */
const dinero = (d: string) => { const [e, c = '00'] = (+d).toFixed(2).split('.'); return `${e.replace(/\B(?=(\d{3})+(?!\d))/g, '.')},${c}` }
/** El vendedor eligió mencionar los valores pendientes del SRI. */
export const conDeuda = (v: Vehiculo) => !!v.mostrarDeuda && +(v.deuda || 0) > 0
/** Sufijo del precio: con la deuda visible, el precio es negociable por ella; si no, el «negociable» de siempre. */
export function sufijoPrecio(v: Vehiculo, normal: string): string {
  if (conDeuda(v)) return ` (${v.negociable ? 'negociable' : 'precio fijo'} · valores pendientes de matrícula: $${dinero(v.deuda)})`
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
  const telefono = tel(c)
  const nombres = Object.fromEntries(GRUPOS_TITULO.map((g) => [g.id, g.nombre]))
  return lista
    .map(([grupo, id, partes, icono]) => ({ id, grupo, nombre: nombres[grupo] ?? grupo, texto: armarTitulo(partes, telefono, icono) }))
    // Red de seguridad: ningún título puede afirmar lo que las etiquetas niegan
    .filter((x) => !contradice(v, x.texto))
    .filter((x, i, arr) => arr.findIndex((y) => y.texto === x.texto) === i)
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
    { id: 'precio', nombre: 'Sobre el precio', texto: `💬 ${bajoDePrecio(v) ? `¡Bajó de precio! Antes $${miles(v.precioAnterior)}, ahora $${miles(v.precio)}, y ${v.negociable ? 'aún es conversable en el patio 🤝' : 'es precio fijo 🔒'}` : `El precio${v.precio ? ` de $${miles(v.precio)}` : ''} ${v.negociable ? 'es conversable en el patio 🤝' : 'es fijo 🔒'}`}${conDeuda(v) ? `, considerando los $${dinero(v.deuda)} pendientes de matrícula` : ''}. Escríbeme al 📲 ${telefono} y lo vemos.` },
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
