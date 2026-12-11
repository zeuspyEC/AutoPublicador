// ¿El monitor se da cuenta? Provoca cada fallo a propósito, de verdad (Chrome, servidor y red reales), y exige el resultado y el MOTIVO esperados.
//   node provocados.cjs [--arbol RUTA] [--sin-correccion RUTA] [--carpeta RUTA] [--solo texto]
// --sin-correccion: una versión de la app con los defectos RC-20 y RC-21, para comprobar que lo detecta.
const fs = require('fs'), path = require('path'), { execFileSync } = require('child_process')
const { ejecutar } = require('./vehiculos.cjs')
const { juzgar } = require('./veredicto.cjs')
const { integridad } = require('./registro.cjs')
const a = process.argv.slice(2), v = (n, d) => { const i = a.indexOf('--' + n); return i < 0 ? d : a[i + 1] }
const arbol = v('arbol', path.join(__dirname, '../..')), sinArreglo = v('sin-correccion'), carpeta = v('carpeta', path.join(__dirname, 'registros/provocados')), solo = v('solo')
const uno = (accion, momento = 100) => [{ accion, momento, vuelta: 1 }]
const enPagina = (f) => (k, x) => x.p.evaluate(f, k.placa)
const RAPIDO = 4000 // cuánto se espera algo que nunca va a pasar

// nombre, opciones, resultado exigido, etapa que lo tiene que delatar
const PRUEBAS = [
  ['agregar sin ningún fallo', { casos: uno('agregar') }, 'APROBADO'],
  ['quitar sin ningún fallo', { casos: uno('quitar') }, 'APROBADO'],
  ['el toque nunca se ejecuta', { casos: uno('agregar'), sinToque: true }, 'INCONCLUSO', 'toque'],
  ['un clic por código donde se exige el del navegador', { casos: uno('agregar'), sinToque: true, durante: enPagina(() => [...document.querySelectorAll('button')].find((x) => x.textContent.startsWith('Agregar 1')).click()) }, 'FALLIDO', 'toque'],
  ['la solicitud no sale del teléfono', { casos: uno('agregar'), limite: RAPIDO, antes: enPagina(() => { const f = window.fetch; window.fetch = (u, i) => (i?.method === 'PUT' ? new Promise(() => {}) : f(u, i)) }) }, 'INCONCLUSO', 'enviada'],
  ['la solicitud no llega al servidor', { casos: uno('agregar'), limite: RAPIDO, antes: (k, x) => { x.r.control.falla = (q) => (q.method === 'PUT' ? 'no-llega' : null) } }, 'INCONCLUSO', 'recibida'],
  ['el servidor lo hace y la respuesta nunca llega', { casos: uno('quitar'), limite: RAPIDO, antes: (k, x) => { x.r.control.falla = (q) => (q.method === 'DELETE' ? 'sin-respuesta' : null) } }, 'INCONCLUSO', 'confirmada'],
  ['responde «guardado» y no guarda (agregar)', { casos: uno('agregar'), antes: (k, x) => { x.r.control.falla = (q) => (q.method === 'PUT' ? 'confirma-sin-guardar' : null) } }, 'FALLIDO', 'persistida'],
  ['responde «quitado» y no quita', { casos: uno('quitar'), antes: (k, x) => { x.r.control.falla = (q) => (q.method === 'DELETE' ? 'confirma-sin-guardar' : null) } }, 'FALLIDO', 'persistida'],
  ['la respuesta y la base no dicen lo mismo', { casos: uno('agregar'), antes: (k, x) => { let n = 0; x.r.control.falla = (q) => (q.method === 'PUT' && ++n === 2 ? 'otra-edicion' : null) } }, 'FALLIDO', 'persistida'],
  ['la pantalla muestra un vehículo que el servidor no tiene', { casos: uno('agregar'), durante: enPagina(() => { const e = document.querySelector('.item-inventario'), c = e.cloneNode(true); c.querySelector('.chapa').textContent = 'TSX9999'; e.parentNode.append(c) }) }, 'FALLIDO', 'visible'],
  ['lo quitado vuelve a aparecer en la pantalla', { casos: uno('quitar'), durante: enPagina((x) => { const e = document.querySelector('.item-inventario'), c = e.cloneNode(true); c.querySelector('.chapa').textContent = x; e.parentNode.append(c); return new Promise((f) => setTimeout(() => { c.remove(); f() }, 200)) }) }, 'FALLIDO', 'sinVaiven'],
  ['lo quitado revive en el servidor antes de reabrir', { casos: uno('quitar'), despues: (k, x) => x.poner(k.placa) }, 'FALLIDO', 'reabierta'],
  ['la pantalla queda sin lista (vacía)', { casos: uno('quitar'), durante: enPagina(() => { for (const e of document.querySelectorAll('.item-inventario')) e.remove() }) }, 'INCONCLUSO', 'visible'],
  ['error de programa en la página', { casos: uno('agregar'), durante: enPagina(() => { setTimeout(() => { throw new Error('provocado') }, 0) }) }, 'FALLIDO', 'sinErrores'],
  ['una comprobación del plan se omite', { casos: [...uno('agregar'), ...uno('quitar'), ...uno('agregar', 60)], omitir: [2] }, 'INCONCLUSO', 'omitido'],
  ['se corta el navegador a mitad de caso', { casos: uno('quitar'), limite: RAPIDO, durante: async (k, x) => { x.b.process().kill('SIGKILL'); await x.dormir(500) } }, 'INCONCLUSO', null],
  ['el servidor se cae antes de atender', { casos: uno('agregar'), limite: RAPIDO, antes: (k, x) => x.s.apagar() }, 'INCONCLUSO', null],
  ['se corta el propio monitor', { casos: uno('quitar'), durante: async (k, x) => { x.monitor().kill('SIGKILL'); await x.dormir(500) }, sinCierre: true }, 'INCONCLUSO', null],
  ['defecto real RC-20 al agregar (app sin la corrección)', { arbol: sinArreglo, casos: uno('agregar', 'hueco') }, 'FALLIDO', 'visible'],
  ['defecto real RC-20 al quitar (app sin la corrección)', { arbol: sinArreglo, casos: uno('quitar', 'hueco') }, 'FALLIDO', 'visible'],
  ['defecto real RC-21 al agregar: una lista vieja lo hace desaparecer un instante', { arbol: sinArreglo, casos: uno('agregar', 'aceptado') }, 'FALLIDO', 'sinVaiven'],
  ['defecto real RC-21 al quitar: una lista vieja lo trae de vuelta un instante', { arbol: sinArreglo, casos: uno('quitar', 'aceptado') }, 'FALLIDO', 'sinVaiven'],
]

;(async () => {
  let mal = 0, hechas = 0, omitidas = 0, buena = null
  fs.mkdirSync(carpeta, { recursive: true })
  const anotar = (bien, nombre, txt) => { hechas++; if (!bien) mal++; console.log(`${bien ? 'ok   ' : 'FALLA'} ${nombre} → ${txt}`) }
  for (const [nombre, o, espera, etapa] of PRUEBAS) {
    if (solo && !nombre.includes(solo)) continue
    if ('arbol' in o && !o.arbol) { omitidas++; console.log(`OMITIDA ${nombre}: falta --sin-correccion`); continue }
    const et = 'prov' + String(PRUEBAS.findIndex((x) => x[0] === nombre) + 1).padStart(2, '0')
    try {
      let e
      try { e = (await ejecutar({ arbol, carpeta, etiqueta: et, provocado: nombre, ...o })).ejecucion } catch (x) { e = fs.readdirSync(carpeta).filter((f) => f.startsWith(et + '-')).sort().at(-1)?.replace('.jsonl', ''); if (!e) throw x }
      const j = juzgar(carpeta, e), c = j.casos.find((x) => x.resultado !== 'APROBADO')
      // La etapa que lo delata tiene que ser la primera anotada como contradicha (o, si es INCONCLUSO, estar entre las que faltan)
      const motivo = !etapa || (etapa === 'omitido' ? /^omitido/.test(c?.razon ?? '') : c?.etapas[etapa]?.v === (espera === 'FALLIDO' ? 'no' : 'falta'))
      const cierre = o.sinCierre ? j.problemas.some((x) => /sin cierre/.test(x)) : true
      anotar(j.resultado === espera && motivo && cierre, nombre, `${j.resultado}${c ? ` · ${c.razon}` : ''}${j.problemas.length ? ` · ${j.problemas.join(' · ')}` : ''}${motivo ? '' : ` (se esperaba en «${etapa}»: ${JSON.stringify(c?.etapas[etapa] ?? null)})`}`)
      if (espera === 'APROBADO' && j.resultado === 'APROBADO') buena ??= e
    } catch (x) { anotar(false, nombre, 'no se pudo provocar: ' + x.message) }
  }
  // Manipular una copia de un registro bueno: cualquier cambio tiene que notarse
  if (buena) {
    const orig = fs.readFileSync(path.join(carpeta, buena + '.jsonl'), 'utf8'), lin = orig.trimEnd().split('\n'), cierres = fs.readFileSync(path.join(carpeta, 'cierres.jsonl'), 'utf8')
    const probar = (nombre, texto, cie = cierres) => {
      const d = fs.mkdtempSync(path.join(carpeta, 'manipulado-')); if (texto !== null) fs.writeFileSync(path.join(d, buena + '.jsonl'), texto); fs.writeFileSync(path.join(d, 'cierres.jsonl'), cie)
      const i = integridad(d, buena), j = juzgar(d, buena); anotar(i.problemas.length > 0 && j.resultado !== 'APROBADO', nombre, `${j.resultado} · ${i.problemas[0] ?? 'no se notó'}`)
    }
    const sin = (k) => lin.filter((_, i) => i !== k).join('\n') + '\n', m = lin.length >> 1
    { const i = integridad(carpeta, buena); anotar(!i.problemas.length, 'registro intacto', 'íntegro') }
    probar('registro con una línea cambiada', orig.replace(/"estado":200/, '"estado":201'))
    probar('registro con una línea de menos', sin(m))
    probar('registro con una línea repetida', [...lin.slice(0, m), lin[m], ...lin.slice(m)].join('\n') + '\n')
    probar('registro sin sus últimas líneas', lin.slice(0, -2).join('\n') + '\n')
    probar('registro cortado a media línea', orig.slice(0, -40))
    probar('registro que ya no está', null)
    probar('cierre borrado', orig, cierres.split('\n').filter((l) => l && !l.includes(buena)).join('\n') + '\n')
    probar('cierre con otro resultado', orig, cierres.replace(`"ejecucion":"${buena}"`, `"ejecucion":"${buena}","nota":"x"`))
  } else anotar(false, 'manipulación de registros', 'no hubo ninguna ejecución aprobada de la que partir')
  const previstas = solo ? hechas : PRUEBAS.length - omitidas + 9
  const bien = !mal && !omitidas && hechas === previstas && hechas > 0
  console.log(`\n${bien ? '✔' : '✖'} ${hechas - mal}/${previstas} situaciones reconocidas${omitidas ? ` · ${omitidas} omitidas: no vale como validación completa` : ''}`)
  process.exit(mal ? 1 : bien ? 0 : 2)
})()
