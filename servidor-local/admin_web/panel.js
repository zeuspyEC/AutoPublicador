// Panel de administración de AutoPublicador. Sin dependencias: todo se arma con textContent (nunca HTML del servidor).
'use strict'
const $ = (id) => document.getElementById(id)
let sesion = null
let ultimoOk = null
let fuenteVivo = null
let tareaVigilada = null

/** Elemento con atributos e hijos (texto o nodos). */
function el(etiqueta, attrs = {}, ...hijos) {
  const n = document.createElement(etiqueta)
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue
    if (k === 'clase') n.className = v
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v)
    else n.setAttribute(k, v === true ? '' : v)
  }
  for (const h of hijos.flat()) if (h !== null && h !== undefined && h !== false) n.append(h instanceof Node ? h : String(h))
  return n
}
const vaciar = (n, ...hijos) => { n.replaceChildren(...hijos.flat().filter(Boolean)); return n }
const bytes = (b) => (b == null ? '—' : b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : b >= 1e6 ? `${Math.round(b / 1e6)} MB` : b >= 1e3 ? `${Math.round(b / 1e3)} KB` : `${b} B`)
const duracion = (s) => {
  if (s == null) return '—'
  const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60)
  return d ? `${d} d ${h} h` : h ? `${h} h ${m} min` : `${m} min`
}
// Fecha y hora: solo se parte la línea entre la fecha y la hora (nunca «2/12/2 | 6» ni «p. | m.»)
const hora = (iso) => (iso ? new Date(iso).toLocaleString('es-EC', { dateStyle: 'short', timeStyle: 'short' }).replace(/(\d) ([ap])\. ?m\./, '$1\u00a0$2.\u00a0m.') : '—')
function cifra(titulo, valor, clase, uso) {
  let barra = null
  if (uso != null) {
    const relleno = el('span')
    relleno.style.width = `${Math.round(uso * 100)}%` // por CSSOM: la política de seguridad no permite estilos en línea
    barra = el('div', { clase: 'barra-uso', title: `${Math.round(uso * 100)} %` }, relleno)
  }
  return el('div', { clase: 'cifra' }, el('small', {}, titulo), el('strong', { clase }, valor), barra)
}

/** Pedido a la API con la sesión (cookie) y el código CSRF; 401 vuelve a la pantalla de entrada. */
async function api(ruta, opciones = {}) {
  const cab = { Accept: 'application/json', ...(opciones.body ? { 'Content-Type': 'application/json' } : {}), ...(sesion ? { 'X-CSRF': sesion.csrf } : {}) }
  const r = await fetch(ruta, { credentials: 'same-origin', ...opciones, headers: cab })
  const datos = await r.json().catch(() => ({}))
  if (r.status === 401 && ruta !== '/api/sesion') { mostrarEntrada(); throw new Error(datos.error || 'Inicia sesión.') }
  if (!r.ok) { const e = new Error(datos.error || `Error ${r.status}`); e.datos = datos; e.estado = r.status; throw e }
  return datos
}

function marcarConexion(ok) {
  const c = $('conexion')
  if (ok) { ultimoOk = new Date(); c.textContent = '● Conectado'; c.className = 'conexion ok' }
  else { c.textContent = `● Sin conexión${ultimoOk ? ` desde ${ultimoOk.toLocaleTimeString('es-EC', { timeStyle: 'short' })}` : ''} · reintentando`; c.className = 'conexion mal' }
}

function mostrarEntrada() {
  sesion = null
  $('panel').hidden = true; $('entrar').hidden = false; $('salir').hidden = true; $('quien').textContent = ''
  if (fuenteVivo) { fuenteVivo.close(); fuenteVivo = null }
}

async function entrar(ev) {
  ev.preventDefault()
  const f = new FormData(ev.target)
  $('error-entrar').textContent = ''
  try {
    sesion = await api('/api/sesion', { method: 'POST', body: JSON.stringify({ usuario: f.get('usuario'), clave: f.get('clave') }) })
    ev.target.reset()
    await abrirPanel()
  } catch (e) { $('error-entrar').textContent = e.message }
}

async function abrirPanel() {
  $('entrar').hidden = true; $('panel').hidden = false; $('salir').hidden = false
  $('quien').textContent = `${sesion.usuario} · ${sesion.rol === 'admin' ? 'administrador' : 'solo lectura'}`
  for (const n of document.querySelectorAll('.solo-admin')) n.hidden = sesion.rol !== 'admin'
  await Promise.allSettled([cargarEstado(), cargarAcciones(), cargarConfig(), cargarRegistro(), cargarRespaldos(), cargarPuntos(), cargarTareas(), cargarAuditoria(), cargarSesiones(), cargarLlaves()])
}

// ── estado ──
async function cargarEstado() {
  try {
    const e = await api('/api/estado')
    marcarConexion(true)
    vaciar($('avisos'), e.avisos.map((a) => el('div', { clase: `aviso${a.nivel === 'error' ? ' error' : ''}` }, a.texto)))
    const s = e.servidor, salud = s.salud || {}
    vaciar($('resumen'),
      cifra('AutoPublicador', s.responde ? 'Funcionando' : 'No responde', s.responde ? 'estado-ok' : 'estado-mal'),
      cifra('Vigilante', s.vigilante ? 'Activo' : 'Detenido', s.vigilante ? 'estado-ok' : 'estado-mal'),
      cifra('Versión', `servidor ${salud.version || '—'} · app ${(s.version || '—').split(' ').pop()}`),
      cifra('Conectados a la app', salud.conectados ?? '—'),
      salud.procesamiento ? cifra('Fotos para Marketplace', salud.procesamiento.texto, salud.procesamiento.estado === 'fallido' ? 'estado-mal' : undefined) : null,
      cifra('Fuentes', salud.fuentes ? Object.entries(salud.fuentes).map(([k, v]) => `${k.toUpperCase()} ${v.ok ? 'bien' : 'falla'}`).join(' · ') || 'sin consultas' : '—'),
      cifra('En el Wi-Fi', e.red.wifi || '—'),
      cifra('Acceso https de la app', e.red.publico || 'cerrado'),
      cifra('Último respaldo', e.respaldos.ultimo ? `${hora(e.respaldos.ultimo.fecha)} (${e.respaldos.cantidad})` : 'ninguno'),
      cifra('Respaldo diario', `a las ${e.respaldos.hora}:00`),
      e.tareaEnCurso ? cifra('Tarea en curso', e.tareaEnCurso.titulo) : null)
    const d = e.dispositivo, m = d.memoria, b = d.bateria
    vaciar($('dispositivo'),
      cifra('Encendido hace', duracion(d.encendidoSeg)),
      cifra('Carga (1/5/15 min)', d.carga ? d.carga.map((x) => x.toFixed(2)).join(' · ') : '—'),
      m ? cifra('Memoria', `${bytes(m.usado)} de ${bytes(m.total)}`, null, m.usado / m.total) : cifra('Memoria', '—'),
      ...d.discos.map((x) => cifra(`Almacenamiento ${x.ruta.includes('sdcard') ? 'compartido' : 'de Termux'}`, `${bytes(x.libre)} libres de ${bytes(x.total)}`, null, x.usado / x.total)),
      cifra('Batería', b ? `${b.porcentaje} % · ${b.enchufado === 'UNPLUGGED' ? 'sin cargar' : 'cargando'}${b.temperatura ? ` · ${Math.round(b.temperatura)} °C` : ''}` : 'necesita Termux:API'),
      !d.procProc ? cifra('Nota', 'Este equipo no es Android: sin datos de /proc') : null)
    vaciar($('procesos'), e.procesos.length ? tabla(['Proceso', 'PID', 'Memoria', 'Activo'], e.procesos.map((p) => [p.nombre, p.pid, p.memoriaMB != null ? `${p.memoriaMB} MB` : '—', duracion(p.activoSeg)])) : el('p', { clase: 'vacio' }, 'Sin datos de procesos.'))
  } catch (err) {
    if (sesion) marcarConexion(false)
    throw err
  }
}

function tabla(cabeceras, filas, ocultables = []) {
  return el('div', { clase: 'envoltura-tabla' }, el('table', { clase: 'tabla' },
    el('thead', {}, el('tr', {}, cabeceras.map((c, i) => el('th', { clase: ocultables.includes(i) ? 'ocultable' : null }, c)))),
    el('tbody', {}, filas.map((f) => el('tr', {}, f.map((c, i) => el('td', { clase: ocultables.includes(i) ? 'ocultable' : null }, c)))))))
}

// ── acciones y tareas ──
const PELIGROSAS = new Set(['servidor-detener', 'revertir', 'actualizar', 'panel-reiniciar', 'dependencias', 'limpiar'])
async function cargarAcciones() {
  if (sesion.rol !== 'admin') return
  const lista = await api('/api/acciones')
  vaciar($('acciones'), lista.map((a) => el('button', { type: 'button', clase: `boton${PELIGROSAS.has(a.id) ? ' peligro' : ''}`, onclick: () => ejecutarAccion(a) }, a.titulo)))
}

async function ejecutarAccion(a) {
  if (PELIGROSAS.has(a.id) && !confirm(`¿Seguro? «${a.titulo}»`)) return
  try {
    const t = await api(`/api/acciones/${a.id}`, { method: 'POST' })
    if (a.id === 'panel-reiniciar') { $('tarea').hidden = false; $('tarea-titulo').textContent = t.aviso; setTimeout(() => location.reload(), 6000); return }
    vigilarTarea(t.id)
  } catch (e) { alert(e.message) }
}

async function vigilarTarea(id) {
  tareaVigilada = id
  $('tarea').hidden = false
  while (tareaVigilada === id) {
    try {
      const t = await api(`/api/tareas/${id}`)
      $('tarea-titulo').textContent = `${t.titulo} — ${t.estado === 'en curso' ? 'en curso…' : t.estado === 'ok' ? 'terminada' : 'con errores'}`
      $('tarea-salida').textContent = t.salida.join('\n')
      $('tarea-salida').scrollTop = 1e9
      if (t.estado !== 'en curso') { cargarTareas(); cargarAuditoria(); cargarEstado().catch(() => {}); cargarRespaldos(); cargarPuntos().catch(() => {}); break }
    } catch { /* el panel pudo reiniciarse (p. ej., al actualizar): se reintenta */ }
    await new Promise((r) => setTimeout(r, 1500))
  }
}

async function cargarTareas() {
  const lista = await api('/api/tareas')
  vaciar($('tareas'), lista.length ? tabla(['Tarea', 'Estado', 'Inicio', 'Usuario', ''], lista.slice(0, 15).map((t) => [t.titulo, t.estado, hora(t.inicio), t.usuario,
    el('button', { type: 'button', clase: 'boton chico', onclick: () => vigilarTarea(t.id) }, 'Ver salida')]), [3]) : el('p', { clase: 'vacio' }, 'Aún no hay tareas.'))
}

async function cargarAuditoria() {
  const filas = await api('/api/auditoria?lineas=60')
  vaciar($('auditoria'), filas.length ? tabla(['Fecha', 'Usuario', 'Operación', 'Resultado', 'IP'], filas.map((f) => [hora(f.fecha), f.usuario || '—', f.accion, f.resultado, f.ip]), [4]) : el('p', { clase: 'vacio' }, 'Sin operaciones registradas.'))
}

// ── registros ──
async function cargarRegistro() {
  const nombre = $('registro').value
  const r = await api(`/api/registros/${nombre}?lineas=300`)
  $('lineas').textContent = r.lineas.join('\n') || '(vacío)'
  $('lineas').scrollTop = 1e9
  if (fuenteVivo) { fuenteVivo.close(); fuenteVivo = null }
  if ($('en-vivo').checked) {
    fuenteVivo = new EventSource(`/api/registros/${nombre}/vivo`) // se reconecta solo si se corta la red
    fuenteVivo.onmessage = (ev) => {
      const pre = $('lineas'), abajo = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 20
      pre.textContent += `\n${JSON.parse(ev.data)}`
      if (pre.textContent.length > 200000) pre.textContent = pre.textContent.slice(-150000)
      if (abajo) pre.scrollTop = 1e9
    }
  }
}

// ── configuración ──
let campos = {}
async function cargarConfig() {
  const c = await api('/api/config')
  campos = c.campos
  const admin = sesion.rol === 'admin'
  vaciar($('config'), Object.entries(c.campos).map(([k, info]) => el('label', {}, k.replaceAll('_', ' ').toLowerCase().replace(/^./, (x) => x.toUpperCase()),
    info.tipo === 'bool'
      ? el('select', { name: k, disabled: !admin }, el('option', { value: '1', selected: c.valores[k] === '1' }, 'Sí'), el('option', { value: '0', selected: c.valores[k] !== '1' }, 'No'))
      : el('input', { name: k, type: 'number', min: info.min, max: info.max, value: c.valores[k], disabled: !admin, inputmode: 'numeric' }),
    el('span', { clase: 'explica' }, info.ayuda))),
  el('label', {}, 'Carpeta de respaldos', el('input', { value: c.soloLectura.RESPALDOS, disabled: true }), el('span', { clase: 'explica' }, 'Se cambia en ajustes.conf (no desde el panel).')))
  vaciar($('historial-config'), c.historial.length ? c.historial.map((h) => el('option', { value: h }, h.replace(/^ajustes-(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d).*$/, '$3/$2/$1 $4:$5:$6'))) : [el('option', { value: '' }, 'Sin versiones anteriores')])
  $('revertir-config').disabled = !c.historial.length
}

async function guardarConfig() {
  const valores = Object.fromEntries([...new FormData($('config')).entries()].filter(([k]) => k in campos))
  const salida = $('salida-config')
  salida.hidden = false; salida.textContent = 'Aplicando…'
  $('guardar-config').disabled = true
  try {
    const r = await api('/api/config', { method: 'PUT', body: JSON.stringify({ valores }) })
    salida.textContent = r.salida.join('\n')
  } catch (e) {
    salida.textContent = [e.message, ...Object.entries(e.datos?.errores || {}).map(([k, v]) => `${k}: ${v}`), ...(e.datos?.salida || [])].join('\n')
  } finally { $('guardar-config').disabled = false; cargarConfig(); cargarAuditoria(); cargarEstado().catch(() => {}) }
}

async function revertirConfig() {
  const version = $('historial-config').value
  if (!version || !confirm('¿Volver a esa configuración y aplicarla?')) return
  const salida = $('salida-config')
  salida.hidden = false; salida.textContent = 'Restaurando…'
  try { salida.textContent = (await api('/api/config/revertir', { method: 'POST', body: JSON.stringify({ version }) })).salida.join('\n') }
  catch (e) { salida.textContent = e.message }
  finally { cargarConfig(); cargarAuditoria() }
}

// ── respaldos ──
async function cargarRespaldos() {
  const lista = await api('/api/respaldos')
  const admin = sesion.rol === 'admin'
  vaciar($('respaldos'), lista.length ? tabla(['Respaldo', 'Fecha', 'Tamaño', ''], lista.map((r) => [r.nombre, hora(r.fecha), bytes(r.tamano),
    admin ? el('span', {}, el('a', { clase: 'boton chico', href: `/api/respaldos/${encodeURIComponent(r.nombre)}`, download: r.nombre }, 'Descargar'), ' ',
      el('button', { type: 'button', clase: 'boton chico peligro', onclick: () => restaurar(r.nombre) }, 'Restaurar')) : '']), [2]) : el('p', { clase: 'vacio' }, 'Aún no hay respaldos.'))
}

async function restaurar(nombre) {
  if (!confirm(`¿Restaurar ${nombre}? Antes se hace un respaldo de lo actual y el servidor se reinicia.`)) return
  try { vigilarTarea((await api(`/api/respaldos/${encodeURIComponent(nombre)}/restaurar`, { method: 'POST' })).id) } catch (e) { alert(e.message) }
}

// ── puntos de restauración ──
const motivoLegible = (m) => ({ programado: 'Programado', manual: 'Manual', panel: 'Desde el panel', 'antes-de-restaurar': 'Antes de restaurar' }[m]
  ?? m.replace(/^antes-de-restaurar-/, 'Antes de restaurar ').replace(/-/g, ' '))

async function cargarPuntos() {
  const { puntos, metricas: m, horas } = await api('/api/puntos')
  const admin = sesion.rol === 'admin'
  $('horas-puntos').textContent = horas.split('-').map((h) => h.padStart(2, '0')).join(', ')
  const e = m.ultimoEnsayo
  vaciar($('metricas-puntos'), cifra('Puntos', String(m.puntos)), cifra('Ocupan', bytes(m.ocupado)), cifra('Sin deduplicar serían', bytes(m.sinDeduplicar)),
    cifra('Libre en el teléfono', bytes(m.libre)), cifra('Base de datos', bytes(m.baseDatos)),
    cifra('Fotos originales', `${m.fotosOriginales?.cantidad ?? 0} · ${bytes(m.fotosOriginales?.bytes ?? 0)}`),
    cifra('Crecimiento', m.crecimientoDiario == null ? '—' : `${bytes(m.crecimientoDiario)} por día`),
    cifra('Se liberaría', m.vencidos ? `${bytes(m.liberable)} (${m.vencidos} vencidos)` : 'nada vencido'),
    cifra('Último ensayo', !e ? 'aún no hay' : `${e.ok ? 'correcto' : 'con problemas'} · ${hora(e.fecha)}`))
  vaciar($('puntos'), puntos.length ? tabla(['Punto', 'Motivo', 'Vehículos', 'Fotos', 'Tamaño', 'Nuevo', ''], puntos.map((p) => [hora(p.fecha), motivoLegible(p.motivo),
    p.unidades, p.fotos, bytes(p.bytes), p.sinCambios ? 'sin cambios' : bytes(p.nuevos),
    admin ? el('span', {}, el('button', { type: 'button', clase: 'boton chico', onclick: () => verificarPunto(p.id) }, 'Verificar'), ' ',
      el('button', { type: 'button', clase: 'boton chico', onclick: () => elegirVehiculo(p) }, 'Un vehículo…'), ' ',
      el('button', { type: 'button', clase: 'boton chico peligro', onclick: () => restaurarPunto(p) }, 'Restaurar todo')) : '']), [1, 4, 5])
    : el('p', { clase: 'vacio' }, 'Aún no hay puntos de restauración.'))
}

async function crearPunto() {
  const b = $('crear-punto')
  b.disabled = true
  try { const p = await api('/api/puntos', { method: 'POST' }); alert(`Punto creado: ${p.unidades} vehículos y ${p.fotos} fotos (ocupó ${bytes(p.nuevos)}).`) } catch (e) { alert(e.message) }
  finally { b.disabled = false; cargarPuntos().catch(() => {}); cargarAuditoria() }
}

async function verificarPunto(id) {
  try {
    const v = await api(`/api/puntos/${encodeURIComponent(id)}/verificar`, { method: 'POST' })
    alert(v.ok ? `Punto íntegro: sus ${v.archivos} archivos se pueden restaurar.` : `Ese punto tiene problemas:\n${v.problemas.join('\n')}`)
  } catch (e) { alert(e.message) }
}

async function restaurarPunto(p) {
  if (!confirm(`¿Volver TODO al punto del ${hora(p.fecha)}?\n\n${p.unidades} vehículos y ${p.fotos} fotos. Lo que cambió después deja de estar activo (antes se guarda lo actual: punto y copia completa, se puede deshacer) y el servidor se reinicia: unos segundos sin servicio. La clave del negocio no cambia.`)) return
  const conAjustes = confirm('¿Restaurar también los ajustes y los usuarios del panel de ese momento?\n\nAceptar: sí · Cancelar: solo catálogo y fotos')
  try { vigilarTarea((await api(`/api/puntos/${encodeURIComponent(p.id)}/restaurar`, { method: 'POST', body: JSON.stringify({ conAjustes }) })).id) } catch (e) { alert(e.message) }
}

async function elegirVehiculo(p) {
  const caja = $('restaurar-vehiculo')
  caja.hidden = false
  vaciar(caja, el('p', { clase: 'vacio' }, 'Cargando los vehículos de ese punto…'))
  try {
    const lista = await api(`/api/puntos/${encodeURIComponent(p.id)}/contenido`)
    const sel = el('select', { 'aria-label': 'Vehículo a restaurar' }, lista.map((v) => el('option', { value: v.placa }, `${v.placa} · ${v.vehiculo} · ${v.fotos} fotos`)))
    vaciar(caja, el('h3', {}, `Restaurar un vehículo (punto del ${hora(p.fecha)})`),
      el('p', { clase: 'explica' }, 'Sus datos vuelven a como estaban y se reponen las fotos que falten: las que ya están no se duplican y las agregadas después se conservan. Antes se guarda un punto de lo actual, así que se puede deshacer.'),
      lista.length ? sel : el('p', { clase: 'vacio' }, 'Ese punto no tiene vehículos.'),
      el('div', { clase: 'fila' },
        lista.length ? el('button', { type: 'button', clase: 'boton peligro', onclick: () => restaurarVehiculo(p, sel.value) }, 'Restaurar este vehículo') : null,
        el('button', { type: 'button', clase: 'boton', onclick: () => { caja.hidden = true } }, 'Cerrar')))
  } catch (e) { vaciar(caja, el('p', { clase: 'error' }, e.message)) }
}

async function restaurarVehiculo(p, placa) {
  if (!confirm(`¿Restaurar ${placa} como estaba el ${hora(p.fecha)}?`)) return
  try {
    const r = await api(`/api/puntos/${encodeURIComponent(p.id)}/restaurar`, { method: 'POST', body: JSON.stringify({ placa }) })
    alert(`${r.placa} restaurado: ${r.fotos.restauradas} fotos repuestas, ${r.fotos.yaEstaban} ya estaban${r.fotos.fallidas ? `, ${r.fotos.fallidas} no se pudieron` : ''}.`)
    $('restaurar-vehiculo').hidden = true
  } catch (e) { alert(e.message) }
  finally { cargarPuntos().catch(() => {}); cargarAuditoria() }
}

// ── sesiones y contraseña ──
async function cargarSesiones() {
  const lista = await api('/api/sesiones')
  vaciar($('sesiones'), tabla(['Usuario', 'IP', 'Desde', 'Último uso', ''], lista.map((s) => [s.usuario + (s.actual ? ' (esta)' : ''), s.ip, hora(s.creada), hora(s.ultimo),
    sesion.rol === 'admin' && !s.actual ? el('button', { type: 'button', clase: 'boton chico peligro', onclick: async () => { await api(`/api/sesiones/${s.id}`, { method: 'DELETE' }).catch((e) => alert(e.message)); cargarSesiones() } }, 'Revocar') : '']), [1]))
}

// ── llaves SSH ──
async function cargarLlaves() {
  const lista = await api('/api/ssh-llaves')
  if (!lista.length) { vaciar($('llaves'), el('p', { clase: 'ayuda' }, 'Ninguna llave autorizada: SSH no acepta a nadie.')); return }
  vaciar($('llaves'), tabla(['Equipo', 'Tipo', 'Huella', ''], lista.map((k) => [k.comentario || '(sin nombre)', k.tipo, k.huella,
    sesion.rol === 'admin' ? el('button', { type: 'button', clase: 'boton chico peligro', onclick: async () => {
      if (!confirm(`¿Quitar la llave de «${k.comentario || k.huella}»? Ese equipo ya no podrá entrar por SSH.`)) return
      await api(`/api/ssh-llaves/${k.id}`, { method: 'DELETE' }).catch((e) => alert(e.message)); cargarLlaves(); cargarAuditoria().catch(() => {})
    } }, 'Quitar') : '']), [1, 2]))
}

async function agregarLlave(ev) {
  ev.preventDefault()
  const f = new FormData(ev.target)
  try {
    const r = await api('/api/ssh-llaves', { method: 'POST', body: JSON.stringify({ llave: String(f.get('llave')).trim() }) })
    $('msg-llave').textContent = r.aviso || `Autorizada: ${r.llave.huella}`
    ev.target.reset(); cargarLlaves(); cargarAuditoria().catch(() => {})
  } catch (e) { $('msg-llave').textContent = e.message }
}

async function cambiarClave(ev) {
  ev.preventDefault()
  const f = new FormData(ev.target)
  try {
    const r = await api('/api/mi-clave', { method: 'POST', body: JSON.stringify({ actual: f.get('actual'), nueva: f.get('nueva') }) })
    $('msg-clave').textContent = r.aviso
    setTimeout(mostrarEntrada, 1500)
  } catch (e) { $('msg-clave').textContent = e.message }
}

// ── arranque ──
$('form-entrar').addEventListener('submit', entrar)
$('form-clave').addEventListener('submit', cambiarClave)
$('form-llave').addEventListener('submit', agregarLlave)
$('salir').addEventListener('click', async () => { await api('/api/sesion', { method: 'DELETE' }).catch(() => {}); mostrarEntrada() })
$('registro').addEventListener('change', () => cargarRegistro().catch(() => {}))
$('en-vivo').addEventListener('change', () => cargarRegistro().catch(() => {}))
$('recargar-registro').addEventListener('click', () => cargarRegistro().catch(() => {}))
$('guardar-config').addEventListener('click', guardarConfig)
$('revertir-config').addEventListener('click', revertirConfig)
$('crear-punto').addEventListener('click', crearPunto)
$('ensayar-punto').addEventListener('click', async () => {
  if (!confirm('¿Ensayar la restauración del último punto?\n\nSe restaura en un servidor aparte (carpeta temporal) y se comprueban vehículos y fotos. No toca nada de lo actual.')) return
  try { vigilarTarea((await api('/api/acciones/ensayo-restauracion', { method: 'POST' })).id) } catch (e) { alert(e.message) }
})

// El estado se refresca cada 10 s: así se nota enseguida si el teléfono o el servidor dejan de responder
setInterval(() => { if (sesion) cargarEstado().catch(() => {}) }, 10000)
setInterval(() => { if (sesion) Promise.allSettled([cargarTareas(), cargarAuditoria(), cargarSesiones()]) }, 30000)

api('/api/sesion').then((s) => { sesion = s; marcarConexion(true); return abrirPanel() }).catch(() => { marcarConexion(true); mostrarEntrada() })
