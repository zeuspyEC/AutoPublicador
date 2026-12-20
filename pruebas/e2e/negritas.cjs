// Títulos recomendados y negritas al copiar, con el portapapeles REAL de Chrome (sin reemplazar navigator.clipboard):
// lo copiado lleva letras negritas de Unicode, el teléfono queda igual y, vuelto a texto normal, es idéntico a lo que se ve.
// node pruebas/e2e/negritas.cjs [--url ...]
const path = require('path')
const { abrirApp, navegador, clic, SALIDA, comprobar } = require('./comun.cjs')
;(async () => {
  const app = await abrirApp()
  const { b, p, errores } = await navegador(app.url)
  const espera = (ms) => new Promise((r) => setTimeout(r, ms))
  const { exigir, fallar, terminar } = comprobar('negritas', 16)
  await b.defaultBrowserContext().overridePermissions(new URL(app.url).origin, ['clipboard-read', 'clipboard-write', 'clipboard-sanitized-write'])
  // El portapapeles de Windows guarda los saltos de línea como \r\n (también el bloc de notas): se comparan como \n
  const leer = () => p.evaluate(() => navigator.clipboard.readText()).then((t) => t.replace(/\r\n/g, '\n'))
  const vaciar = () => p.evaluate(() => navigator.clipboard.writeText('(vacío)'))
  const NEGRITA = /[\u{1D5D4}-\u{1D7FF}]/u
  // Lo que se ve en el campo del título elegido y lo que se pega
  const elegido = () => p.$eval('.lista-titulos li.elegido textarea', (t) => t.value)
  const copiarElegido = async () => { await vaciar(); await p.$eval('.lista-titulos li.elegido button.copiar', (x) => x.click()); await espera(400); return leer() }
  // Solo las letras negritas vuelven a lo normal (como sinNegrita de la app): NFKC del texto entero cambiaría también «‼️» por «!!»
  const normal = (s) => p.evaluate((s) => s.replace(/[\u{1D400}-\u{1D7FF}]\p{M}*/gu, (x) => x.normalize('NFKC')), s)
  const modo = async (nombre) => { await clic(p, '.negritas button', nombre); await espera(300) }
  try {
    p.on('dialog', (d) => d.accept())
    await p.type('textarea.entrada', 'Kia Rio 1.4 2016 manual 85.000 km matrícula 2025 cero multas $11500 negociable a toda prueba aire pantalla aros')
    await clic(p, 'button', 'Generar publicación')
    await p.waitForSelector('.lista-titulos li', { timeout: 20000 }); await espera(800)

    // 1) Recomendados: pestaña abierta la primera vez, 6 títulos, cada uno con su motivo
    const rec = await p.evaluate(() => ({
      activa: document.querySelector('.grupos-titulo .pestana.activa')?.textContent,
      motivos: [...document.querySelectorAll('.lista-titulos li .motivo-recomendado')].map((x) => x.textContent),
      items: document.querySelectorAll('.lista-titulos li').length,
      tipos: document.querySelectorAll('.grupos-titulo .pestana').length,
      total: document.querySelector('.resultados h3 small')?.textContent,
    }))
    console.log('   ', rec.activa, '·', rec.total, '·', rec.motivos.join(' | '))
    exigir(/Recomendados/.test(rec.activa) && rec.items === 6 && rec.motivos.length === 6, 'la primera vez se abren los 6 recomendados, cada uno con su motivo')
    exigir(+/\d+/.exec(rec.total)[0] >= 70 && rec.tipos >= 20, `más variedad: ${rec.total}, ${rec.tipos} pestañas`)
    await p.$eval('.lista-titulos li', (x) => x.click()); await espera(200)

    // 2) «Lo importante» (predeterminado): gancho y precio en negrita; marca, modelo, año y teléfono normales
    const ver = await elegido()
    let c = await copiarElegido()
    console.log('    visto:  ', ver, '\n    pegado: ', c)
    exigir(NEGRITA.test(c) && /KIA RIO 2016/.test(c) && c.endsWith('0987.654.321'), 'copia con negritas, deja «KIA RIO 2016» y el teléfono normales')
    exigir(await normal(c) === ver, 'vuelto a texto normal es idéntico a lo que se ve (no se pierde ni cambia nada)')
    exigir(await p.$eval('.lista-titulos li.elegido .vista-negrita', (x) => x.textContent) === c, 'la vista «así se pega» muestra exactamente lo copiado')
    exigir(/\$\u{1D7ED}\u{1D7ED}\.\u{1D7F1}\u{1D7EC}\u{1D7EC}/u.test(c), 'el precio sale en números negritos ($𝟭𝟭.𝟱𝟬𝟬)')

    // 3) Descripción: encabezados y etiquetas en negrita, texto normal al deshacerlas, el teléfono intacto
    const d = await p.$eval('.descripcion textarea', (t) => t.value)
    await vaciar(); await clic(p, '.descripcion button', 'Copiar descripción'); await espera(400)
    const cd = await leer()
    const nd = await normal(cd)
    if (nd !== d) { const x = d.split('\n'), y = nd.split('\n'), i = x.findIndex((l, k) => l !== y[k]); console.log('    distinta, línea', i, JSON.stringify(x[i]), '→', JSON.stringify(y[i]), '· pegado:', JSON.stringify(cd.split('\n')[i])) }
    exigir(NEGRITA.test(cd) && nd === d && cd.includes('0987.654.321'), 'la descripción se copia con negritas y vuelve a ser idéntica')

    // 4) «Todo»: no queda ni una letra normal (fuera del teléfono, que son números)
    await modo('Todo')
    c = await copiarElegido()
    exigir(!/[A-Za-z]/.test(c) && /[0-9]/.test(c) && await normal(c) === ver, 'con «Todo» ninguna letra queda normal y el texto sigue idéntico')

    // 5) «Sin negritas»: igual que antes de esta versión
    await modo('Sin negritas')
    c = await copiarElegido()
    exigir(c === ver && !NEGRITA.test(c), 'con «Sin negritas» se copia el texto tal cual')
    exigir(!(await p.$('.lista-titulos li.elegido .vista-negrita')), 'sin negritas no hay vista previa')

    // 6) Se recuerda en el teléfono
    await modo('Todo')
    await p.reload({ waitUntil: 'networkidle0' }); await espera(800)
    if (!(await p.$('.lista-titulos li'))) { await clic(p, 'button', 'Generar publicación'); await p.waitForSelector('.lista-titulos li', { timeout: 20000 }); await espera(500) }
    exigir(/Todo/.test(await p.$eval('.negritas button[aria-checked="true"]', (x) => x.textContent)), 'la opción elegida se recuerda al volver a abrir')
    await modo('Lo importante')

    // 7) Todos los tipos y la pestaña «Todos»: cada título sigue con precio y número, y el elegido se copia bien
    await clic(p, '.grupos-titulo button', 'Todos'); await espera(300)
    const todos = await p.$$eval('.lista-titulos li textarea', (xs) => xs.map((x) => x.value))
    exigir(todos.length >= 70 && todos.every((t) => t.includes('$11.500') && /0987\.654\.321$/.test(t) && [...t].length <= 100), `los ${todos.length} títulos llevan precio y número y caben en 100 caracteres`)
    await clic(p, '.grupos-titulo button', 'Llama la atención'); await espera(300)
    await p.$eval('.lista-titulos li', (x) => x.click()); await espera(200)
    const at = await elegido(); c = await copiarElegido()
    exigir(at.startsWith('👀') && NEGRITA.test(c) && await normal(c) === at, 'un título de un tipo nuevo se elige y se copia con negritas')

    // 8) El historial copia igual
    await clic(p, 'button', 'Guardar en el historial'); await espera(300)
    await clic(p, 'nav button', 'Historial'); await espera(400)
    await vaciar(); await clic(p, '.historial button', 'Copiar título'); await espera(400)
    const h = await leer()
    exigir(NEGRITA.test(h) && await normal(h) === at, 'el historial copia el título con las mismas negritas')
    await clic(p, 'nav button', 'Crear'); await espera(400)

    await p.$eval('.negritas', (x) => x.scrollIntoView()); await espera(300); await p.screenshot({ path: path.join(SALIDA, 'negritas.png') })
    exigir(await p.evaluate(() => Math.max(document.documentElement.scrollWidth, innerWidth) <= 391), 'sin desplazamiento horizontal en el celular')
    exigir(!errores.length, 'sin errores ' + errores.join('|'))
  } catch (err) { fallar(err) }
  await b.close(); app.cerrar?.()
  terminar()
})()
