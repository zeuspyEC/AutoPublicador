// ¿El criterio común reconoce una prueba que no demuestra nada? Corre pruebas de mentira, en procesos aparte, y mira qué resultado dan.
//   node pruebas/criterio.prueba.cjs
const { spawnSync } = require('child_process'), path = require('path')
const { comprobar, leerResultado } = require('./criterio.cjs')
const { exigir, terminar } = comprobar('criterio', 18)
const correr = (codigo) => {
  const r = spawnSync(process.execPath, ['-e', `const { comprobar, todas } = require(${JSON.stringify(path.join(__dirname, 'criterio.cjs'))}); ${codigo}`], { encoding: 'utf8', timeout: 20000 })
  return { ...leerResultado(r.stdout, r.status), salida: r.status, txt: r.stdout }
}
const ver = (codigo, espera, que) => { const r = correr(codigo); exigir(r.resultado === espera && r.salida === { APROBADO: 0, FALLIDO: 1, INCONCLUSO: 2 }[espera], `${que} → ${r.resultado}, salida ${r.salida}${r.motivo ? ` (${r.motivo})` : ''}`) }
ver("const t = comprobar('x', 2); t.exigir(true, 'a'); t.exigir(true, 'b'); t.terminar()", 'APROBADO', 'todas hechas y verdaderas')
ver("const t = comprobar('x', 2); t.exigir(true, 'a'); t.exigir(false, 'b'); t.terminar()", 'FALLIDO', 'una falsa')
ver("const t = comprobar('x', 2); t.terminar()", 'INCONCLUSO', 'ninguna comprobación')
ver("const t = comprobar('x', 0); t.terminar()", 'INCONCLUSO', 'cero previstas')
ver("const t = comprobar('x'); t.exigir(true, 'a'); t.terminar()", 'INCONCLUSO', 'no dice cuántas hace')
ver("const t = comprobar('x', 2); t.exigir(true, 'a'); t.terminar()", 'INCONCLUSO', 'menos de las previstas')
ver("const t = comprobar('x', 1); t.exigir(true, 'a'); t.exigir(true, 'b'); t.terminar()", 'INCONCLUSO', 'más de las previstas')
ver("const t = comprobar('x', 1); t.exigir(undefined, 'a'); t.terminar()", 'INCONCLUSO', 'dato ausente (undefined)')
ver("const t = comprobar('x', 1); t.exigir('algo', 'a'); t.terminar()", 'INCONCLUSO', 'un valor que no es sí o no')
ver("const t = comprobar('x', 1); t.exigir(true, 'a'); t.omitir('sin archivo'); t.terminar()", 'INCONCLUSO', 'algo omitido')
ver("const t = comprobar('x', 1); t.exigir(todas([], () => true), 'a'); t.terminar()", 'FALLIDO', 'lista vacía')
ver("const t = comprobar('x', 1); t.exigir(true, 'a'); t.fallar(new Error('se cayó')); t.terminar()", 'FALLIDO', 'error a mitad de camino')
ver("const t = comprobar('x', 2); t.exigir(true, 'a'); process.exit(0)", 'INCONCLUSO', 'termina antes de tiempo con salida 0')
ver("const t = comprobar('x', 1); t.exigir(true, 'a')", 'INCONCLUSO', 'nunca llega a su final')
// Desde fuera tampoco se acepta un aprobado que no cuadra
const bueno = 'ok     a\nRESULTADO {"prueba":"x","resultado":"APROBADO","previstas":1,"hechas":1,"falladas":0,"sinDato":0,"omitidas":[]}\n'
exigir(leerResultado(bueno, 0).resultado === 'APROBADO', 'leído desde fuera: aprobado completo')
exigir(leerResultado('CORRECTO\n', 0).resultado === 'INCONCLUSO', 'salida 0 sin la línea de resultado: no aprueba')
exigir(leerResultado(bueno, null).resultado === 'INCONCLUSO', 'proceso cortado después de decir aprobado: no aprueba')
exigir(leerResultado(bueno.replace('ok     a\n', ''), 0).resultado === 'INCONCLUSO', 'dice una comprobación que no se ve en la salida: no aprueba')
terminar()
