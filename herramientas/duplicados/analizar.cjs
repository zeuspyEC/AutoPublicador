// Inventario de funciones de AutoPublicador y búsqueda de repetidas: nombres iguales/parecidos y cuerpos iguales/parecidos.
//   npm i --prefix herramientas/duplicados typescript@5.9.3   (una vez: TypeScript 7 no trae la interfaz de compilador para JS)
//   node herramientas/duplicados/analizar.cjs                  → herramientas/duplicados/informe.md (+ inventario.json)
// Registro de la primera revisión y decisiones: docs/REVISION-DUPLICADOS.md
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')
const RAIZ = path.resolve(__dirname, '../..')
const ts = require('typescript')
const AQUI = __dirname

function archivos(dir, ext, fuera = /node_modules|\.venv|__pycache__|dist|\.test\.|pruebas_/) {
  const r = []
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const f = path.join(dir, e.name)
    if (fuera.test(f)) continue
    if (e.isDirectory()) r.push(...archivos(f, ext, fuera))
    else if (ext.test(e.name)) r.push(f)
  }
  return r
}

const funciones = []
function registrar(file, sf, nombre, nodo, cuerpo, parametros) {
  const texto = cuerpo.getText(sf)
  const tokens = []
  const sc = ts.createScanner(ts.ScriptTarget.Latest, true, ts.LanguageVariant.JSX, texto)
  for (let k = sc.scan(); k !== ts.SyntaxKind.EndOfFileToken; k = sc.scan()) {
    const t = sc.getTokenText()
    tokens.push(k === ts.SyntaxKind.StringLiteral || k === ts.SyntaxKind.NoSubstitutionTemplateLiteral ? 'STR' : k === ts.SyntaxKind.NumericLiteral ? 'NUM' : t)
  }
  funciones.push({ nombre, archivo: path.relative(RAIZ, file).replace(/\\/g, '/'), linea: sf.getLineAndCharacterOfPosition(nodo.getStart(sf)).line + 1, parametros, tokens, largo: tokens.length, texto: texto.slice(0, 300) })
}

for (const file of [...archivos(`${RAIZ}/src`, /\.(ts|tsx)$/), ...archivos(`${RAIZ}/servidor/src`, /\.js$/), ...archivos(`${RAIZ}/servidor-local/admin_web`, /\.js$/)]) {
  const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const visitar = (n) => {
    const params = (f) => (f.parameters ?? []).map((p) => p.name.getText(sf)).join(', ')
    if ((ts.isFunctionDeclaration(n) || ts.isMethodDeclaration(n)) && n.name && n.body) registrar(file, sf, n.name.getText(sf), n, n.body, params(n))
    else if (ts.isVariableDeclaration(n) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))) registrar(file, sf, n.name.getText(sf), n, n.initializer.body, params(n.initializer))
    else if (ts.isPropertyAssignment(n) && n.initializer && (ts.isArrowFunction(n.initializer) || ts.isFunctionExpression(n.initializer))) registrar(file, sf, n.name.getText(sf), n, n.initializer.body, params(n.initializer))
    ts.forEachChild(n, visitar)
  }
  visitar(sf)
}
const PYTHON = [`${RAIZ}/servidor-local/.venv/Scripts/python.exe`, `${RAIZ}/servidor-local/.venv/bin/python`].find((f) => fs.existsSync(f)) ?? 'python3'
const py = JSON.parse(execFileSync(PYTHON, [path.join(AQUI, 'analizar_py.py'), `${RAIZ}/servidor-local`], { encoding: 'utf8', maxBuffer: 64 << 20 }))
funciones.push(...py)

const sinTildes = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[_-]/g, '')
const gramas = (t, n = 4) => { const s = new Set(); for (let i = 0; i + n <= t.length; i++) s.add(t.slice(i, i + n).join('\u0001')); return s }
const jaccard = (a, b) => { let i = 0; for (const x of a) if (b.has(x)) i++; return i / (a.size + b.size - i || 1) }
const lev = (a, b) => { const d = Array.from({ length: a.length + 1 }, (_, i) => [i]); for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); return d[a.length][b.length] }

const utiles = funciones.filter((f) => f.largo >= 12)
utiles.forEach((f) => { f.g = gramas(f.tokens) })
const pares = []
for (let i = 0; i < utiles.length; i++) for (let j = i + 1; j < utiles.length; j++) {
  const a = utiles[i], b = utiles[j]
  if (Math.min(a.largo, b.largo) / Math.max(a.largo, b.largo) < 0.5) continue
  const s = jaccard(a.g, b.g)
  if (s >= 0.55) pares.push({ similitud: +s.toFixed(2), a: `${a.archivo}:${a.linea} ${a.nombre}(${a.parametros})`, b: `${b.archivo}:${b.linea} ${b.nombre}(${b.parametros})`, largo: Math.max(a.largo, b.largo) })
}
pares.sort((x, y) => y.similitud - x.similitud || y.largo - x.largo)

const IGNORAR_NOMBRES = new Set(['main', 'render', 'cerrar', 'medir'])
const porNombre = new Map()
for (const f of funciones) { const k = sinTildes(f.nombre); if (k.length < 4 || IGNORAR_NOMBRES.has(k)) continue; (porNombre.get(k) ?? porNombre.set(k, []).get(k)).push(f) }
const mismoNombre = [...porNombre.entries()].filter(([, l]) => new Set(l.map((f) => f.archivo)).size > 1).map(([k, l]) => ({ nombre: k, donde: l.map((f) => `${f.archivo}:${f.linea}`) }))
const claves = [...porNombre.keys()]
const parecidos = []
for (let i = 0; i < claves.length; i++) for (let j = i + 1; j < claves.length; j++) {
  const a = claves[i], b = claves[j]
  if (Math.min(a.length, b.length) < 6) continue
  const d = lev(a, b)
  if (d > 0 && d <= 2) parecidos.push({ a: `${a} (${porNombre.get(a).map((f) => f.archivo + ':' + f.linea).join(', ')})`, b: `${b} (${porNombre.get(b).map((f) => f.archivo + ':' + f.linea).join(', ')})`, distancia: d })
}

fs.writeFileSync(path.join(AQUI, 'inventario.json'), JSON.stringify(funciones.map(({ tokens, g, ...f }) => f), null, 1))
const md = [`# Inventario: ${funciones.length} funciones (${funciones.filter((f) => f.archivo.endsWith('.py')).length} Python)`, '',
  `## Cuerpos parecidos (Jaccard de 4-gramas ≥ 0,55): ${pares.length}`, ...pares.map((p) => `- ${p.similitud} · ${p.a}  ⇄  ${p.b}`), '',
  `## Mismo nombre en archivos distintos: ${mismoNombre.length}`, ...mismoNombre.map((m) => `- ${m.nombre}: ${m.donde.join(' · ')}`), '',
  `## Nombres casi iguales (distancia ≤ 2): ${parecidos.length}`, ...parecidos.map((p) => `- ${p.a}  ~  ${p.b}`)]
fs.writeFileSync(path.join(AQUI, 'informe.md'), md.join('\n'))
console.log(md[0], `\npares ${pares.length} · mismo nombre ${mismoNombre.length} · casi iguales ${parecidos.length}`)
