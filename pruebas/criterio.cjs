// Criterio ÚNICO de aprobación de todas las pruebas. Tres resultados:
//   APROBADO    se hicieron TODAS las comprobaciones previstas y cada una dio verdadero.
//   FALLIDO     alguna dio falso, o la prueba se detuvo por un error.
//   INCONCLUSO  falta evidencia: ninguna comprobación, menos (o más) de las previstas, un dato que no se pudo obtener,
//               una omisión, o la prueba terminó sin llegar al final. Nunca cuenta como aprobado.
// Salida del proceso: 0, 1 o 2, y una última línea «RESULTADO {…}» que lee verificar.mjs con leerResultado().
const fs = require('fs')
const CODIGO = { APROBADO: 0, FALLIDO: 1, INCONCLUSO: 2 }

/** @param {number} previstas cuántas comprobaciones hace la prueba completa: si se hacen otras, algo se saltó (o cambió la prueba) */
function comprobar(nombre, previstas) {
  const c = { hechas: 0, falladas: 0, sinDato: 0, omitidas: [] }
  let terminada = false
  const resumen = () => {
    const faltantes = []
    if (!Number.isInteger(previstas) || previstas < 1) faltantes.push('la prueba no dice cuántas comprobaciones hace')
    else if (c.hechas !== previstas) faltantes.push(`se hicieron ${c.hechas} comprobaciones de ${previstas} previstas`)
    if (c.sinDato) faltantes.push(`${c.sinDato} sin dato`)
    if (c.omitidas.length) faltantes.push(`omitidas: ${c.omitidas.join(' · ')}`)
    if (!terminada) faltantes.push('la prueba no llegó a su final')
    const resultado = c.falladas ? 'FALLIDO' : faltantes.length ? 'INCONCLUSO' : 'APROBADO'
    return { prueba: nombre, resultado, previstas: previstas ?? null, hechas: c.hechas, falladas: c.falladas, sinDato: c.sinDato, omitidas: c.omitidas, motivo: faltantes.join(' · ') || undefined }
  }
  /** Solo `true` aprueba y solo `false` es un fallo comprobado: cualquier otra cosa (undefined, null, un texto…) es falta de evidencia. */
  const exigir = (valor, que) => {
    c.hechas++
    if (valor === true) return void console.log('ok   ', que)
    if (valor === false) { c.falladas++; return void console.log('FALLA', que) }
    c.sinDato++; console.log('SIN DATO', que, `(se obtuvo ${String(valor)?.slice(0, 80)})`)
  }
  const omitir = (motivo) => { c.omitidas.push(motivo); console.log('OMITIDA', motivo) }
  const fallar = (e) => { c.falladas++; console.log('FALLA', 'la prueba se detuvo:', e?.stack ?? String(e)) }
  const terminar = () => {
    terminada = true
    const r = resumen()
    console.log(`\n${r.resultado}: ${r.hechas - r.falladas - r.sinDato < 0 ? 0 : r.hechas - r.falladas - r.sinDato} de ${r.previstas} comprobaciones${r.motivo ? ` · ${r.motivo}` : ''}`)
    process.exitCode = CODIGO[r.resultado]
    process.stdout.write(`RESULTADO ${JSON.stringify(r)}\n`, () => process.exit(CODIGO[r.resultado]))
  }
  // Si el proceso acaba por cualquier otro camino, queda dicho: nunca con salida 0
  process.on('exit', () => { if (terminada) return; const r = resumen(); process.exitCode = CODIGO[r.resultado]; fs.writeSync(1, `RESULTADO ${JSON.stringify(r)}\n`) })
  return { exigir, omitir, fallar, terminar }
}

/** «Todos cumplen» sobre una lista que además tiene que tener algo: [].every(…) es verdadero y no demuestra nada. */
const todas = (lista, f) => lista.length > 0 && lista.every(f)

/** Lee el resultado de una prueba desde fuera: sin la línea RESULTADO, con cuentas que no cuadran o con otra salida, no hay aprobado. */
function leerResultado(salida, estado) {
  const lineas = String(salida ?? '').split(/\r?\n/).filter((l) => l.startsWith('RESULTADO {'))
  let r = null
  try { if (lineas.length === 1) r = JSON.parse(lineas[0].slice(10)) } catch { /* línea cortada */ }
  if (!r || !(r.resultado in CODIGO)) return { resultado: estado === 1 ? 'FALLIDO' : 'INCONCLUSO', motivo: lineas.length > 1 ? 'dio más de un resultado' : 'no dejó su resultado (¿se interrumpió?)' }
  if (r.resultado !== 'APROBADO') return r
  const ok = String(salida).split(/\r?\n/).filter((l) => l.startsWith('ok    ')).length
  const mal = estado !== 0 ? `dice APROBADO pero salió con ${estado}` : !(r.previstas > 0) || r.hechas !== r.previstas || r.falladas || r.sinDato || r.omitidas.length ? 'dice APROBADO y sus cuentas no cuadran' : ok !== r.hechas ? `dice ${r.hechas} comprobaciones y se ven ${ok}` : ''
  return mal ? { ...r, resultado: 'INCONCLUSO', motivo: mal } : r
}

module.exports = { comprobar, todas, leerResultado, CODIGO }
