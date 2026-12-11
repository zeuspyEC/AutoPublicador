// Registro de eventos que solo crece (JSONL) y su cierre. Cada línea lleva el hash de la anterior: una línea quitada, repetida o
// cambiada rompe la cadena. El final cortado lo delata el cierre, que va en otro archivo (cierres.jsonl) con la cantidad de eventos,
// el último hash y el hash del archivo entero.
const fs = require('fs'), path = require('path'), crypto = require('crypto')
const CERO = '0'.repeat(64)
const sha = (x) => crypto.createHash('sha256').update(x).digest('hex')
const linea = (prev, datos) => { const cuerpo = JSON.stringify({ ...datos, prev }); return { h: sha(cuerpo), texto: cuerpo.slice(0, -1) + `,"h":"${sha(cuerpo)}"}\n` } }

class Registro {
  constructor(archivo) { this.archivo = archivo; this.fd = fs.openSync(archivo, 'ax'); this.n = 0; this.prev = CERO } // «x»: nunca sobre otro
  anotar(datos) {
    const { h, texto } = linea(this.prev, { n: ++this.n, t: new Date().toISOString(), ...datos })
    fs.writeSync(this.fd, texto); this.prev = h
    return this.n
  }
  terminar() { fs.fsyncSync(this.fd); fs.closeSync(this.fd); fs.chmodSync(this.archivo, 0o444) }
}

/** Lee un registro y comprueba la cadena. No interpreta nada. */
function leer(archivo) {
  const problemas = [], eventos = []
  if (!fs.existsSync(archivo)) return { eventos, problemas: ['no existe el registro'], ultimo: CERO, sha: null }
  const crudo = fs.readFileSync(archivo, 'utf8')
  if (crudo && !crudo.endsWith('\n')) problemas.push('la última línea está cortada')
  let prev = CERO
  crudo.split('\n').filter(Boolean).forEach((l, i) => {
    let e
    try { e = JSON.parse(l) } catch { problemas.push(`línea ${i + 1}: no se puede leer`); return }
    const { h, ...resto } = e
    if (sha(JSON.stringify(resto)) !== h) problemas.push(`línea ${i + 1}: alterada`)
    if (resto.prev !== prev) problemas.push(`línea ${i + 1}: no sigue a la anterior (falta, sobra o se repite)`)
    if (resto.n !== i + 1) problemas.push(`línea ${i + 1}: número ${resto.n}`)
    prev = h; eventos.push(e)
  })
  return { eventos, problemas, ultimo: prev, sha: sha(crudo) }
}

/** Añade el cierre de una ejecución, encadenado con los cierres anteriores. */
function cerrar(carpeta, datos) {
  const archivo = path.join(carpeta, 'cierres.jsonl'), antes = leer(archivo)
  if (fs.existsSync(archivo) && antes.problemas.length) throw new Error('cierres.jsonl está dañado: ' + antes.problemas[0])
  fs.appendFileSync(archivo, linea(antes.ultimo, { n: antes.eventos.length + 1, t: new Date().toISOString(), ...datos }).texto)
}

/** ¿El registro está completo y es el mismo que se cerró? Devuelve los problemas (lista vacía = íntegro). */
function integridad(carpeta, ejecucion) {
  const r = leer(path.join(carpeta, `${ejecucion}.jsonl`)), c = leer(path.join(carpeta, 'cierres.jsonl'))
  const problemas = [...r.problemas, ...(c.problemas.map((x) => 'cierres: ' + x))]
  const suyos = c.eventos.filter((x) => x.ejecucion === ejecucion)
  if (suyos.length !== 1) problemas.push(suyos.length ? 'tiene más de un cierre' : 'sin cierre: la ejecución no terminó')
  else {
    if (suyos[0].eventos !== r.eventos.length) problemas.push(`el cierre dice ${suyos[0].eventos} eventos y hay ${r.eventos.length}`)
    if (suyos[0].ultimo !== r.ultimo) problemas.push('el último hash no es el del cierre')
    if (suyos[0].sha !== r.sha) problemas.push('el archivo no es el que se cerró')
  }
  return { eventos: r.eventos, cierre: suyos[0] ?? null, problemas, ultimo: r.ultimo, sha: r.sha }
}
module.exports = { Registro, leer, cerrar, integridad, sha }
