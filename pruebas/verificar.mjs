#!/usr/bin/env node
// Verificación de TODO el sistema antes de subir o publicar (la corre sola el gancho de «git push»: .githooks/pre-push).
//   npm run verificar                → rápida (2–4 min): tipos, app + contrato, servidor del teléfono, comandos del teléfono
//   npm run verificar -- --completa  → además compila y corre las pruebas de punta a punta (navegadores + servidor de prueba)
// Si algo falla, termina con error y dice qué. Nada de esto toca producción: todo corre con datos temporales.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const RAIZ = fileURLToPath(new URL('..', import.meta.url))
const completa = process.argv.includes('--completa')
const enWindows = process.platform === 'win32'
const python = [join(RAIZ, 'servidor-local/.venv/Scripts/python.exe'), join(RAIZ, 'servidor-local/.venv/bin/python')].find(existsSync)
  ?? (enWindows ? 'python' : 'python3')

// Pruebas de punta a punta con un servidor de prueba en esta misma computadora. Las de placas y catálogo consultan el SRI,
// la ATM y la AMT de verdad: si esas páginas no responden, fallan.
const E2E = ['catalogo-servidor', 'sincronia', 'migracion', 'catalogo', 'catalogo-casos', 'catalogo-historial', 'placas', 'placas-historial', 'tiempo-real',
  'amt-app', 'apariencia', 'sin-conexion', 'carpeta', 'fotos-guardadas', 'fotos-subiendo', 'catalogo-lento']

const pasos = [
  ['Tipos (TypeScript)', 'npx', ['tsc', '-b']],
  ['App y contrato único (vitest)', 'npm', ['test']],
  ['Servidor del teléfono: servidor, panel y respaldos', python, ['pruebas.py'], 'servidor-local'],
  ['Comandos del teléfono: sintaxis', 'bash', ['-n', 'servidor-local/android/autopublicador', 'servidor-local/android/arranque.sh', 'servidor-local/android/instalar.sh']],
  ['Comando del teléfono: restaurar e importar con datos de prueba', 'bash', ['servidor-local/pruebas_comando.sh']],
]
if (completa) {
  pasos.push(['Compilación de la app', 'npm', ['run', 'build']])
  for (const e of E2E) pasos.push([`Punta a punta: ${e}`, 'node', [`pruebas/e2e/${e}.cjs`]])
}

const resultado = []
for (const [nombre, cmd, args, carpeta] of pasos) {
  const inicio = Date.now()
  process.stdout.write(`• ${nombre}… `)
  const r = spawnSync(cmd, args, { cwd: join(RAIZ, carpeta ?? ''), encoding: 'utf8', shell: enWindows && ['npx', 'npm'].includes(cmd),
    env: { ...process.env, PYTHONIOENCODING: 'utf-8', NO_COLOR: '1' }, maxBuffer: 64 * 1024 * 1024, timeout: 20 * 60 * 1000 })
  const ok = r.status === 0
  const seg = Math.round((Date.now() - inicio) / 1000)
  // Cuántas pasaron, fallaron y se omitieron (lo dice cada herramienta): un «ok» solo no cuenta las que no corrieron
  const cuentas = (`${r.stdout}\n${r.stderr}`.replace(/\x1b\[[0-9;]*m/g, '').match(/(?:\d+ aprobadas · .*omitidas|Tests {2}.*\))/) ?? [''])[0].replace(/^Tests +/, '')
  console.log(`${ok ? 'ok' : 'FALLÓ'} (${seg} s)${cuentas && ` · ${cuentas}`}`)
  if (!ok) {
    const salida = `${r.stdout ?? ''}\n${r.stderr ?? ''}${r.error ? `\n${r.error.message}` : ''}`.trim().split('\n')
    const claves = salida.filter((l) => /FALLA|FAIL|Error|error|✖|×|se saltó|AssertionError|Traceback/.test(l)).slice(-25)
    console.log((claves.length ? claves : salida.slice(-25)).map((l) => `    ${l}`).join('\n'))
  }
  resultado.push({ nombre, ok })
}
const fallas = resultado.filter((x) => !x.ok)
console.log(fallas.length
  ? `\n✖ ${fallas.length} de ${resultado.length} pasos fallaron: ${fallas.map((x) => x.nombre).join(' · ')}`
  : `\n✔ Todo verificado (${resultado.length} pasos${completa ? ', con punta a punta' : ''}).`)
process.exit(fallas.length ? 1 : 0)
