#!/usr/bin/env node
// Verificación de TODO el sistema antes de subir o publicar (la corre sola el gancho de «git push»: .githooks/pre-push).
//   npm run verificar                → rápida (2–4 min): tipos, app + contrato, servidor del teléfono, comandos del teléfono
//   npm run verificar -- --completa  → además compila y corre las pruebas de punta a punta (navegadores + servidor de prueba)
//   … --completa --continuar         → retoma una vuelta cortada (la PC se quedó sin memoria y el sistema la detuvo): repite
//                                      solo lo que no aprobó, y solo si el código y la compilación son EXACTAMENTE los mismos
//                                      (si cambió algo, vuelve a correr todo). Correrla en primer plano: en segundo plano el
//                                      sistema la detiene cuando falta memoria (pasó en cada versión hasta la 0.45).
// Cada paso queda APROBADO, FALLIDO o INCONCLUSO (criterio.cjs): sale con 0 solo si TODOS quedaron aprobados. Lo que dijo cada
// uno queda en pruebas/e2e/salida/bateria. Nada de esto toca producción: todo corre con datos temporales.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const { leerResultado, CODIGO } = createRequire(import.meta.url)('./criterio.cjs')
const RAIZ = fileURLToPath(new URL('..', import.meta.url))
const completa = process.argv.includes('--completa')
const continuar = process.argv.includes('--continuar')
const enWindows = process.platform === 'win32'
const python = [join(RAIZ, 'servidor-local/.venv/Scripts/python.exe'), join(RAIZ, 'servidor-local/.venv/bin/python')].find(existsSync)
  ?? (enWindows ? 'python' : 'python3')

// Pruebas de punta a punta con un servidor de prueba en esta misma computadora. Las de placas y catálogo consultan el SRI,
// la ATM y la AMT de verdad: si esas páginas no responden, no aprueban.
const E2E = ['catalogo-servidor', 'sincronia', 'migracion', 'catalogo', 'catalogo-casos', 'catalogo-historial', 'placas', 'placas-historial', 'tiempo-real',
  'amt-app', 'apariencia', 'etiquetas', 'etiquetas-fb', 'sugerencias', 'deuda', 'sin-conexion', 'carpeta', 'fotos-guardadas', 'fotos-subiendo', 'catalogo-lento', 'catalogo-recarga', 'forzado', 'negritas', 'feria', 'roles', 'tarjetas', 'pdfs', 'dibujante', 'ficha-catalogo']
// Las que no corren aquí, con su motivo: una prueba que no esté en ninguna de las dos listas detiene la verificación
const APARTE = {
  puerta: 'levanta la puerta de Cloudflare en esta PC; se corre al cambiar servidor/ o la puerta',
  lote: 'informe de 15 placas reales contra el SRI; se corre al cambiar la consulta de placas',
}

// ── Cómo se lee cada herramienta ── El código de salida 0 nunca basta: tiene que decir cuántas hizo, y ninguna omitida.
const limpia = (s) => s.replace(/\x1b\[[0-9;]*m/g, '')
const sinCuentas = { resultado: 'INCONCLUSO', motivo: 'no dijo cuántas pruebas hizo' }
const leer = {
  salida: (txt, estado) => ({ resultado: estado === 0 ? 'APROBADO' : estado === null ? 'INCONCLUSO' : 'FALLIDO' }), // compilar y revisar sintaxis: no tienen comprobaciones que contar
  criterio: leerResultado,
  vitest(txt, estado) {
    const t = /^ *Tests +(.*)$/m.exec(txt)?.[1]
    if (!t) return estado ? { resultado: 'FALLIDO', motivo: 'no terminó' } : sinCuentas
    const n = (x) => Number(new RegExp(`(\\d+) ${x}`).exec(t)?.[1] ?? 0)
    const otras = n('skipped') + n('todo'), archivos = /^ *Test Files +(.*)$/m.exec(txt)?.[1] ?? ''
    return { resultado: estado !== 0 || n('failed') ? 'FALLIDO' : !n('passed') || otras || /skipped/.test(archivos) ? 'INCONCLUSO' : 'APROBADO', motivo: `${n('passed')} aprobadas${otras ? ` · ${otras} omitidas` : ''}` }
  },
  servidor(txt, estado) { // pruebas.py ya falla si se salta una obligatoria; aquí se exige que lo diga
    const m = /(\d+) aprobadas · (\d+) fallidas · (\d+) omitidas \((\d+) obligatorias\)/.exec(txt)
    if (!m) return estado ? { resultado: 'FALLIDO', motivo: 'no terminó' } : sinCuentas
    const permitidas = (txt.match(/^Omitida \(permitida\): .*$/gm) ?? []).map((x) => x.slice(21))
    return { resultado: estado !== 0 || +m[2] ? 'FALLIDO' : !+m[1] || +m[4] || permitidas.length !== +m[3] ? 'INCONCLUSO' : 'APROBADO', motivo: `${m[1]} aprobadas${permitidas.length ? ` · omitidas con motivo aceptado: ${permitidas.join(' · ')}` : ''}` }
  },
  monitor(txt, estado) { // pruebas/auditoria: APROBADO … 12/12 aprobados
    const m = /^(APROBADO|FALLIDO|INCONCLUSO) \S+: (\d+)\/(\d+) aprobados/m.exec(txt)
    if (!m) return { resultado: estado === 1 ? 'FALLIDO' : 'INCONCLUSO', motivo: 'no dejó su resultado' }
    return { resultado: m[1] === 'APROBADO' && (estado !== 0 || m[2] !== m[3] || +m[3] !== MONITOR) ? 'INCONCLUSO' : m[1], motivo: `${m[2]} de ${MONITOR} casos con evidencia completa` }
  },
  comando(txt, estado) {
    const bien = (txt.match(/^ok {4}/gm) ?? []).length, mal = (txt.match(/^FALLA /gm) ?? []).length
    return { resultado: estado !== 0 || mal ? 'FALLIDO' : bien !== COMANDO ? 'INCONCLUSO' : 'APROBADO', motivo: `${bien} de ${COMANDO} comprobaciones` }
  },
}
const COMANDO = (readFileSync(join(RAIZ, 'servidor-local/pruebas_comando.sh'), 'utf8').match(/^ *exigir '/gm) ?? []).length

const MONITOR = 12 // 3 de agregar y 3 de quitar en cada uno de los dos momentos que fallaban siempre (RC-20 y RC-21)

const pasos = [
  ['Criterio de aprobación', 'node', ['pruebas/criterio.prueba.cjs'], leer.criterio],
  ['Tipos (TypeScript)', 'npx', ['tsc', '-b'], leer.salida],
  ['App y contrato único (vitest)', 'npm', ['test'], leer.vitest],
  ['Servidor del teléfono: servidor, panel y respaldos', python, ['pruebas.py'], leer.servidor, 'servidor-local'],
  ['Comandos del teléfono: sintaxis', 'bash', ['-n', 'servidor-local/android/autopublicador', 'servidor-local/android/arranque.sh', 'servidor-local/android/instalar.sh'], leer.salida],
  ['Comando del teléfono: restaurar e importar con datos de prueba', 'bash', ['servidor-local/pruebas_comando.sh'], leer.comando],
]
if (completa) {
  pasos.push(['Compilación de la app', 'npm', ['run', 'build'], leer.salida])
  for (const e of E2E) pasos.push([`Punta a punta: ${e}`, 'node', [`pruebas/e2e/${e}.cjs`], leer.criterio])
  pasos.push(['Monitor independiente: agregar y quitar durante una recarga', 'node', ['pruebas/auditoria/vehiculos.cjs', '--etiqueta', 'bateria', '--agregar', '0', '--quitar', '0', '--hueco', '3', '--aceptado', '3'], leer.monitor])
}
/** Huella de lo compilado: las pruebas de punta a punta tienen que haber corrido todas sobre la misma compilación. */
const huella = () => {
  const dist = join(RAIZ, 'dist'), h = createHash('sha256')
  if (!existsSync(dist)) return null
  for (const f of readdirSync(dist, { recursive: true }).map(String).sort()) if (statSync(join(dist, f)).isFile()) h.update(f.replace(/\\/g, '/')).update(readFileSync(join(dist, f)))
  return h.digest('hex')
}

/** Huella del código que se prueba: el último commit, lo cambiado sobre él y los archivos nuevos sin commit. */
const huellaCodigo = () => {
  const git = (...a) => spawnSync('git', a, { cwd: RAIZ, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 }).stdout ?? ''
  const h = createHash('sha256').update(git('rev-parse', 'HEAD')).update(git('diff', 'HEAD', '--binary'))
  for (const f of git('ls-files', '--others', '--exclude-standard').split('\n').filter(Boolean).sort()) {
    try { h.update(f).update(readFileSync(join(RAIZ, f))) } catch { /* se borró mientras tanto */ }
  }
  return h.digest('hex')
}

const SALIDA = join(RAIZ, 'pruebas/e2e/salida/bateria')
const PROGRESO = join(RAIZ, 'pruebas/e2e/salida/progreso-bateria.json')
const codigo = huellaCodigo()
let previo = null
if (continuar) {
  try { previo = JSON.parse(readFileSync(PROGRESO, 'utf8')) } catch { /* no hay vuelta anterior */ }
  if (previo?.codigo !== codigo) { console.log('• --continuar: el código cambió desde la vuelta anterior (o no hay una): se prueba todo de nuevo.'); previo = null }
}
rmSync(SALIDA, { recursive: true, force: true }); mkdirSync(SALIDA, { recursive: true })
const resultado = []
const guardarProgreso = () => writeFileSync(PROGRESO, JSON.stringify({ codigo, compilacion: compilada, aprobados: resultado.filter((r) => r.resultado === 'APROBADO').map((r) => r.nombre) }, null, 1))
const sueltas = readdirSync(join(RAIZ, 'pruebas/e2e')).filter((f) => f.endsWith('.cjs') && f !== 'comun.cjs').map((f) => f.slice(0, -4)).filter((f) => !E2E.includes(f) && !(f in APARTE))
if (sueltas.length) { console.log(`• Pruebas que nadie corre: ${sueltas.join(', ')} → INCONCLUSO`); resultado.push({ nombre: 'Pruebas que nadie corre', resultado: 'INCONCLUSO', motivo: sueltas.join(', ') }) }
let compilada = null
for (const [nombre, cmd, args, juez, carpeta] of pasos) {
  // Retomar: lo que ya aprobó con este mismo código (y, después de compilar, con esta misma compilación) no se repite
  if (previo?.aprobados.includes(nombre) && (nombre !== 'Compilación de la app' || huella() === previo.compilacion) && (!compilada || huella() === compilada)) {
    if (nombre === 'Compilación de la app') compilada = previo.compilacion
    console.log(`• ${nombre}… APROBADO (en la vuelta anterior, mismo código)`)
    resultado.push({ nombre, resultado: 'APROBADO', motivo: 'en la vuelta anterior, mismo código' })
    guardarProgreso()
    continue
  }
  const inicio = Date.now()
  process.stdout.write(`• ${nombre}… `)
  const r = spawnSync(cmd, args, { cwd: join(RAIZ, carpeta ?? ''), encoding: 'utf8', shell: enWindows && ['npx', 'npm'].includes(cmd),
    env: { ...process.env, PYTHONIOENCODING: 'utf-8', NO_COLOR: '1' }, maxBuffer: 64 * 1024 * 1024, timeout: 20 * 60 * 1000 })
  const txt = limpia(`${r.stdout ?? ''}\n${r.stderr ?? ''}${r.error ? `\n${r.error.message}` : ''}`)
  const j = juez(txt, r.status)
  if (nombre === 'Compilación de la app') compilada = huella()
  else if (compilada && huella() !== compilada) Object.assign(j, { resultado: j.resultado === 'FALLIDO' ? 'FALLIDO' : 'INCONCLUSO', motivo: 'la compilación cambió a mitad de la verificación' })
  const seg = Math.round((Date.now() - inicio) / 1000), cuentas = j.motivo ?? (j.hechas ? `${j.hechas} de ${j.previstas} comprobaciones` : '')
  console.log(`${j.resultado} (${seg} s)${cuentas && ` · ${cuentas}`}`)
  writeFileSync(join(SALIDA, `${String(resultado.length + 1).padStart(2, '0')}-${nombre.replace(/[^\p{L}\d]+/gu, '-')}.log`), txt)
  if (j.resultado !== 'APROBADO') {
    const salida = txt.trim().split('\n')
    const claves = salida.filter((l) => /FALLA|FAIL|SIN DATO|OMITIDA|Error|error|✖|×|se saltó|AssertionError|Traceback/.test(l)).slice(-25)
    console.log((claves.length ? claves : salida.slice(-25)).map((l) => `    ${l}`).join('\n'))
  }
  resultado.push({ nombre, resultado: j.resultado, motivo: cuentas || undefined, segundos: seg })
  guardarProgreso()
}
if (completa) for (const [e, por] of Object.entries(APARTE)) console.log(`  (aparte: ${e} — ${por})`)
const de = (x) => resultado.filter((r) => r.resultado === x)
const total = de('FALLIDO').length ? 'FALLIDO' : de('INCONCLUSO').length || resultado.length < pasos.length ? 'INCONCLUSO' : 'APROBADO'
writeFileSync(join(SALIDA, 'resumen.json'), JSON.stringify({ fin: new Date().toISOString(), completa, compilacion: compilada, resultado: total, pasos: resultado, aparte: completa ? APARTE : undefined }, null, 1))
console.log(`\n${total === 'APROBADO' ? '✔' : '✖'} ${total}: ${de('APROBADO').length} de ${pasos.length} pasos aprobados${completa ? ', con punta a punta' : ''}`
  + ['FALLIDO', 'INCONCLUSO'].map((x) => de(x).length ? `\n  ${x}: ${de(x).map((r) => r.nombre).join(' · ')}` : '').join(''))
process.exitCode = CODIGO[total]
