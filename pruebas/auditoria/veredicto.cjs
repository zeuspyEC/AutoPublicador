// Veredicto de cada caso SOLO con los eventos guardados por el monitor. No conoce al ejecutor ni lo que él cree que pasó.
//   node veredicto.cjs CARPETA EJECUCION          todos los casos      node veredicto.cjs CARPETA EJECUCION 12   el caso 12, evento por evento
// Cada etapa da: si (hay evidencia y coincide) · no (hay evidencia y contradice) · falta (no hay evidencia).
// FALLIDO si alguna contradice; INCONCLUSO si a alguna le falta evidencia; APROBADO solo si todas tienen evidencia y coinciden.
const { integridad } = require('./registro.cjs')
const SI = 'si', NO = 'no', FALTA = 'falta'
const igual = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort())

function etapas(plan, ev, config) {
  const { placa, accion } = plan, agregar = accion === 'agregar'
  const de = (fuente, tipo) => ev.filter((e) => e.fuente === fuente && e.tipo === tipo)
  const foto = (tipo, motivo) => de(tipo === 'pantalla' ? 'navegador' : 'base', tipo).filter((e) => e.motivo === motivo).at(-1)
  const debe = (placas) => placas.includes(placa) === agregar
  const r = {}, poner = (k, v, por) => { r[k] = { v, por } }
  // Un par pantalla + base sirve si existen los dos, la lista está dibujada y no está vacía (siempre hay un vehículo de control)
  const par = (motivo) => {
    const p = foto('pantalla', motivo), b = foto('estado', motivo)
    if (!p || !b) return { falta: `sin ${!p ? 'pantalla' : 'base de datos'} (${motivo})` }
    if (!Array.isArray(p.placas) || !p.placas.length) return { falta: `la pantalla no mostraba ninguna lista (${motivo})` }
    if (!Array.isArray(b.unidades) || !b.unidades.length) return { falta: `la base no devolvió vehículos (${motivo})` }
    return { n: b.n, p: p.placas, b: b.unidades.map((u) => u.placa), u: b.unidades, doc: p.documento }
  }
  const previo = par('previo'), final = par('final'), reab = par('reabierto')
  if (previo.falta) poner('previo', FALTA, previo.falta)
  else poner('previo', igual(previo.p, previo.b) && previo.b.includes(placa) !== agregar ? SI : NO, `pantalla ${previo.p} · base ${previo.b}`)

  const toques = de('navegador', 'toque').filter((e) => e.control === accion)
  const t = toques[0]
  if (!t) poner('toque', FALTA, 'ningún clic llegó al botón')
  else if (toques.length > 1) poner('toque', NO, `${toques.length} clics en vez de uno`)
  else if (t.objetivo !== placa) poner('toque', NO, `el clic fue para ${t.objetivo}`)
  else if (config.exigirConfiable && !t.confiable) poner('toque', NO, 'el clic no lo produjo el navegador')
  else poner('toque', SI, `${t.texto} (${t.confiable ? 'entrada real del navegador' : 'clic por código'})`)

  // El caso es «tocar mientras la lista se recarga»: sin esa recarga no se probó nada. Se guarda cuánto antes o después cayó DE VERDAD el toque
  const desde = de('monitor', 'asentamiento').find((e) => e.motivo === 'previo')?.n, hasta = de('monitor', 'asentamiento').find((e) => e.motivo === 'final')?.n ?? Infinity
  const pedida = de('red', 'peticion').find((e) => e.metodo === 'GET' && e.ruta === '/catalogo' && e.n > desde && e.n < hasta), llego = pedida && de('red', 'respuesta').find((e) => e.id === pedida.id)
  if (!llego) poner('recarga', FALTA, 'la lista no se volvió a pedir durante el caso')
  else if (!t) poner('recarga', FALTA, 'sin clic no hay momento que medir')
  else { poner('recarga', SI, `toque a ${Math.round(t.tp - Date.parse(llego.t))} ms de llegar la lista (previsto: ${plan.momento})`); r.recarga.ms = Math.round(t.tp - Date.parse(llego.t)) }

  // Desde aquí todo va por identificador de operación, nacido DESPUÉS del toque y para esta placa
  // Vale lo ocurrido HASTA la foto final: lo que se envió o confirmó después no puede contradecirla ni completarla
  const corte = foto('estado', 'final')?.n ?? Infinity, hastaFinal = (e) => e.n <= corte
  const tipoOp = agregar ? 'guardar' : 'borrar', metodo = agregar ? 'PUT' : 'DELETE'
  const ops = [...new Set(de('navegador', 'anotada').filter((e) => t && e.n > t.n && hastaFinal(e) && e.placa === placa && e.accion === tipoOp).map((e) => e.op))]
  poner('anotada', ops.length ? SI : FALTA, ops.length ? `operaciones ${ops.map((x) => x.slice(0, 8)).join(', ')}` : 'ninguna operación de esta placa entró en la cola después del clic')
  const cada = (f) => { if (!ops.length) return [FALTA, 'no hay operación que seguir']; const x = ops.map(f), m = x.find(([v]) => v === NO) ?? x.find(([v]) => v === FALTA); return m ?? [SI, x.map(([, p]) => p).join(' · ')] }
  const ids = (op) => `${op.slice(0, 8)}`
  const pets = (op) => de('red', 'peticion').filter((e) => e.op === op && hastaFinal(e))
  poner('enviada', ...cada((op) => { const x = pets(op); if (!x.length) return [FALTA, `${ids(op)} nunca salió`]; return x.every((e) => e.metodo === metodo && e.placa === placa) ? [SI, `${ids(op)} ${metodo}`] : [NO, `${ids(op)} salió para otra cosa`] }))
  const filas = de('base', 'estado').filter(hastaFinal).flatMap((e) => e.operaciones ?? [])
  poner('recibida', ...cada((op) => { const f = filas.find((x) => x.id === op); return f ? [SI, `${ids(op)} anotada por el servidor (${f.estado})`] : [FALTA, `${ids(op)} no está en la base del servidor`] }))
  const cambios = de('base', 'estado').filter(hastaFinal).flatMap((e) => e.cambios ?? []).filter((c) => c.placa === placa && c.tipo === (agregar ? 'alta' : 'baja'))
  if (!cambios.length) poner('procesada', FALTA, `el historial del servidor no tiene ${agregar ? 'el alta' : 'la baja'}`)
  else poner('procesada', cambios.length === 1 ? SI : NO, `${cambios.length} ${agregar ? 'alta' : 'baja'}${cambios.length > 1 ? 's' : ''} en el historial`)
  const resp = (op) => de('red', 'respuesta').filter((e) => e.op === op && e.completa && hastaFinal(e))
  poner('confirmada', ...cada((op) => { const x = resp(op); if (!x.length) return [FALTA, `${ids(op)} sin respuesta completa`]; const b = x.find((e) => e.estado >= 200 && e.estado < 300); return b ? [SI, `${ids(op)} ${b.estado}`] : [NO, `${ids(op)} respondió ${x.at(-1).estado}`] }))
  const confirmada = r.confirmada.v === SI, edicion = (x) => x.u.find((u) => u.placa === placa)?.edicion

  if (final.falta) poner('persistida', FALTA, final.falta)
  else if (!debe(final.b)) poner('persistida', confirmada ? NO : FALTA, `${confirmada ? 'el servidor confirmó, pero' : 'sin confirmar y'} la base ${agregar ? 'no tiene' : 'todavía tiene'} ${placa}`)
  else if (agregar && confirmada) {
    // La última respuesta confirmada y la base hablan de la misma edición del vehículo
    const ult = ops.flatMap(resp).filter((e) => e.estado < 300).sort((a, b) => a.n - b.n).at(-1), ed = edicion(final)
    if (ult?.edicion == null || ed == null) poner('persistida', FALTA, 'no se conoce la edición guardada')
    else poner('persistida', ult.edicion === ed ? SI : NO, `edición ${ed} en la base, ${ult.edicion} en la respuesta`)
  } else poner('persistida', SI, `base ${final.b}`)
  const contraste = (k, x) => {
    if (x.falta) return poner(k, FALTA, x.falta)
    const bien = igual(x.p, x.b) && debe(x.p)
    poner(k, bien ? SI : confirmada ? NO : FALTA, `pantalla ${x.p} · base ${x.b}${!bien && !confirmada ? ' (operación sin confirmar)' : ''}`)
  }
  contraste('visible', final); contraste('reabierta', reab)
  // Y lo último que el servidor confirmó, incluso después de la foto final, es lo que quedó guardado
  if (agregar && r.reabierta.v === SI) {
    const ult = de('red', 'respuesta').filter((e) => e.op && e.placa === placa && e.completa && e.estado < 300 && e.n < reab.n).at(-1)
    if (ult && ult.edicion !== edicion(reab)) poner('reabierta', NO, `edición ${edicion(reab)} en la base, ${ult.edicion} en la última respuesta`)
  }
  if (!reab.falta && !final.falta && reab.doc === final.doc) poner('reabierta', FALTA, 'la app no se volvió a abrir')

  // Lo quitado no vuelve a salir y lo agregado no desaparece, ni un instante, mientras la misma pantalla sigue abierta
  const listas = t ? de('navegador', 'lista').filter((e) => e.n > t.n && e.documento === t.documento && Array.isArray(e.placas)) : []
  let logrado = false, malo = null
  for (const e of listas) { if (debe(e.placas)) logrado = true; else if (logrado) malo ??= e }
  if (!t) poner('sinVaiven', FALTA, 'sin clic no hay desde dónde mirar')
  else if (malo) poner('sinVaiven', NO, `${agregar ? 'desapareció' : 'reapareció'} en el evento ${malo.n}`)
  else poner('sinVaiven', logrado ? SI : r.visible.v === NO ? NO : FALTA, logrado ? `${listas.length} cambios de la lista` : 'la lista nunca mostró el resultado')

  const asentado = ['previo', 'final', 'reabierto'].map((m) => de('monitor', 'asentamiento').filter((e) => e.motivo === m).at(-1))
  const sin = asentado.findIndex((e) => !e?.logrado)
  poner('terminada', sin < 0 ? SI : FALTA, sin < 0 ? 'sin peticiones ni cambios pendientes' : `${['previo', 'final', 'reabierto'][sin]}: ${asentado[sin]?.pendiente ?? 'no se llegó a observar'}`)
  const errs = de('navegador', 'error'), inc = ev.filter((e) => e.tipo === 'incidente')
  if (errs.length) poner('sinErrores', NO, errs[0].texto); else if (inc.length) poner('sinErrores', FALTA, 'interrupción: ' + inc[0].texto); else poner('sinErrores', SI, '')
  return r
}

function juzgar(carpeta, ejecucion, sinCierre = false) {
  const i = integridad(carpeta, ejecucion)
  const problemas = sinCierre ? i.problemas.filter((x) => !/^(sin cierre|cierres: no existe)/.test(x)) /* al cerrar, el cierre aún no está */ : i.problemas
  const cab = i.eventos.find((e) => e.fuente === 'monitor' && e.tipo === 'inicio'), planes = i.eventos.filter((e) => e.fuente === 'ejecutor' && e.tipo === 'plan')
  const casos = (planes[0]?.casos ?? []).map((plan) => {
    const ev = i.eventos.filter((e) => e.caso === plan.caso)
    const tandas = ev.filter((e) => e.tipo === 'caso-inicio').length, fin = ev.some((e) => e.tipo === 'caso-fin')
    if (!tandas) return { ...plan, resultado: 'INCONCLUSO', etapas: {}, razon: 'omitido: estaba en el plan y no se ejecutó' }
    const r = etapas(plan, ev, cab?.config ?? {})
    if (tandas > 1) r.unaVez = { v: NO, por: `se ejecutó ${tandas} veces` }
    if (!fin) r.completo = { v: FALTA, por: 'el caso se interrumpió' }
    const m = Object.entries(r).find(([, x]) => x.v === NO) ?? Object.entries(r).find(([, x]) => x.v !== SI)
    return { ...plan, resultado: !m ? 'APROBADO' : m[1].v === NO ? 'FALLIDO' : 'INCONCLUSO', etapas: r, razon: m ? `${m[0]}: ${m[1].por}` : '' }
  })
  if (!cab) problemas.push('sin inicio')
  if (planes.length !== 1) problemas.push(`${planes.length} planes en vez de uno`)
  if (!casos.length) problemas.push('ningún caso previsto')
  const extra = i.eventos.filter((e) => e.tipo === 'caso-inicio' && !casos.some((c) => c.caso === e.caso)).length
  if (extra) problemas.push(`${extra} casos fuera del plan`)
  if (cab && !sinCierre && i.eventos.filter((e) => e.tipo === 'huella').some((e) => e.huella !== cab.huella)) problemas.push('el código cambió durante la medición')
  const n = (x) => casos.filter((c) => c.resultado === x).length
  const cuentas = { previstos: casos.length, aprobados: n('APROBADO'), fallidos: n('FALLIDO'), inconclusos: n('INCONCLUSO') }
  const resultado = cuentas.fallidos ? 'FALLIDO' : problemas.length || cuentas.inconclusos || !casos.length ? 'INCONCLUSO' : 'APROBADO'
  return { ejecucion, resultado, cuentas, problemas, casos, integridad: i, cabecera: cab }
}
module.exports = { juzgar, etapas }

if (require.main === module) {
  const [,, carpeta, ejecucion, caso] = process.argv, j = juzgar(carpeta, ejecucion)
  if (caso) {
    const c = j.casos.find((x) => String(x.caso) === caso)
    if (!c) { console.log('ese caso no está en el plan'); process.exit(2) }
    console.log(`Caso ${c.caso} · ${c.accion} ${c.placa} · momento ${c.momento} → ${c.resultado}${c.razon ? ` (${c.razon})` : ''}\n`)
    for (const [k, x] of Object.entries(c.etapas)) console.log(`  ${x.v.padEnd(5)} ${k.padEnd(11)} ${x.por}`)
    console.log('\nEventos originales:')
    for (const e of j.integridad.eventos.filter((x) => String(x.caso) === caso)) { const { n, t, fuente, tipo, caso: _, prev, h, ...d } = e; console.log(`  #${n} ${t.slice(11, 23)} ${fuente}/${tipo} ${JSON.stringify(d).slice(0, 260)}`) }
  } else {
    for (const c of j.casos) if (c.resultado !== 'APROBADO') console.log(`  ${c.resultado} caso ${c.caso} ${c.accion} ${c.placa} momento ${c.momento} — ${c.razon}`)
    for (const p of j.problemas) console.log('  ✖', p)
    console.log(`${j.resultado} ${ejecucion}: ${j.cuentas.aprobados}/${j.cuentas.previstos} aprobados · ${j.cuentas.fallidos} fallidos · ${j.cuentas.inconclusos} inconclusos · huella ${j.cabecera?.huella}`)
  }
  process.exit({ APROBADO: 0, FALLIDO: 1, INCONCLUSO: 2 }[j.resultado])
}
