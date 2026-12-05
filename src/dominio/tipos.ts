// Tipos del dominio: el vendedor (perfil), el vehículo y de dónde salió cada dato.

/** Moto, scooter, cuadrón o tricimoto según su tipo/carrocería (una sola definición para el catálogo y AutoPublicador):
 * sin puertas ni tracción y con el cilindraje en cc. «Crossover» NO es moto. */
export const TIPO_MOTO = /\bmoto|scooter|cuadr[oó]n|tricimoto|enduro|motoneta|chopper|pistera/i
/** Placa de moto en Ecuador: dos letras, tres números y una letra (AB123C). */
export const PLACA_MOTO = /^[A-Z]{2}\d{3}[A-Z]$/

/** ¿El vehículo de AutoPublicador es una moto? Por su tipo, por la placa o por el motor en cc («150 cc»). */
export const vehiculoEsMoto = (v: { carroceria: string; motor: string }, placa = ''): boolean =>
  TIPO_MOTO.test(v.carroceria) || PLACA_MOTO.test(placa) || /\bcc$/i.test(v.motor.trim())

/** Una moto con placa es a gasolina (las eléctricas no se matriculan) y su caja no se pregunta: no se le piden
 * transmisión ni combustible. */
export const COMBUSTIBLE_MOTO = 'Gasolina'

/** Forma de escribir el teléfono para que Facebook no lo oculte (nunca se publica «limpio»). */
export type EstiloTelefono = 'guiones' | 'puntos' | 'diagonales' | 'mixto' | 'emoji'

export interface Perfil {
  nombre: string
  telefono: string // tal como lo escribió el vendedor; se normaliza al formatear
  estiloTelefono: EstiloTelefono
  horario: string // opcional, p. ej. «Todos los días de 08:30 a 17:30»
}

export interface Vehiculo {
  marca: string
  modelo: string
  version: string
  anio: string
  motor: string // cilindraje en litros: «1.6»
  transmision: '' | 'Manual' | 'Automática'
  combustible: string
  kilometraje: string // solo dígitos: «120000»
  color: string
  carroceria: string
  traccion: string
  puertas: string
  precio: string // solo dígitos
  precioAnterior: string
  deuda: string // valores pendientes de matrícula en el SRI (USD): «83.78»
  mostrarDeuda: boolean // el vendedor decide si se menciona; va junto al precio como motivo de «negociable»
  matricula: string // «Al día 2025», «Al día»
  ceroMultas: boolean
  procedencia: string // «Argentina»
  equipamiento: string[]
  notas: string // estado, mecánica, detalles libres
  negociable: boolean
  recibeCambio: boolean
  fullEquipo: boolean
  aTodaPrueba: boolean
  etiquetas: string[] // etiquetas propias marcadas para este vehículo
}

/** De dónde salió cada dato: así se sabe qué se escribió, qué se investigó y qué se corrigió a mano. */
export type Origen = 'texto' | 'sri' | 'amt' | 'wikipedia' | 'google' /* solo publicaciones guardadas antes de v0.22 */ | 'manual' | 'catalogo' | 'auto' // catalogo: llegó del catálogo (misma placa); auto: precio anterior detectado
export type Origenes = Partial<Record<keyof Vehiculo, Origen>>

export interface Beneficio {
  id: string
  texto: string
  activo: boolean
}

export interface Ajustes {
  beneficios: Beneficio[]
  servidorPlacas: string // opcional: URL del servidor de placas propio (carpeta /servidor); vacío = el predeterminado
  ubicacion: string
  etiquetas: string[] // etiquetas propias creadas por el vendedor, disponibles para todos los vehículos
  tema: Tema // apariencia: la del teléfono, clara u oscura
  letra: 'normal' | 'grande'
  respuestas: RespuestaPropia[] // respuestas rápidas escritas por el vendedor
}

export type Tema = 'sistema' | 'claro' | 'oscuro'

/** Respuesta rápida propia: {vehiculo}, {precio}, {telefono}, {nombre} y {ubicacion} se reemplazan con los datos actuales. */
export interface RespuestaPropia { id: string; nombre: string; texto: string }

export const VEHICULO_VACIO: Vehiculo = {
  marca: '', modelo: '', version: '', anio: '', motor: '', transmision: '', combustible: '', kilometraje: '',
  color: '', carroceria: '', traccion: '', puertas: '', precio: '', precioAnterior: '', deuda: '', mostrarDeuda: false, matricula: '',
  ceroMultas: false, procedencia: '', equipamiento: [], notas: '', negociable: true, recibeCambio: true, // lo habitual del negocio; al desmarcar «negociable» el precio es fijo
  fullEquipo: false, aTodaPrueba: false, etiquetas: [],
}

export const UBICACION_PREDETERMINADA = 'Sector El Inca (Norte de Quito)'

/** Formas de pago: son fijas en las plantillas (contado, tarjeta, auto o moto como parte de pago; sin financiamiento). */
export const hablaDePagos = (s: string) => /financi|cr[eé]dito|cuotas|tarjeta|contado|parte de pago/i.test(s)

export const BENEFICIOS_PREDETERMINADOS: Beneficio[] = [
  { id: 'negociable', texto: 'Precio negociable en el patio (trato directo)', activo: true },
  { id: 'mecanico', texto: 'Trae a tu mecánico de confianza sin compromiso', activo: true },
  { id: 'garantia', texto: 'Garantía incluida', activo: true },
  { id: 'entrega', texto: 'Entrega inmediata', activo: true },
  { id: 'notaria', texto: 'Escritura directa en notaría', activo: true },
]
