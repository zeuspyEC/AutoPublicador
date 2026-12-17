// Catálogo con TODAS las combinaciones de fotos y datos: sin fotos, 1 foto, 2 fotos, 14 fotos, una placa que solo tiene
// la ATM (AAA0001: Nissan 1976, sin SRI) y una que no existe en ninguna fuente (XXX0000). Comprueba hojas, hoja de fotos, textos, que nada se salga de la hoja, la opción sin hoja de fotos,
// quitar todas las fotos y el PDF real.   node pruebas/e2e/catalogo-casos.cjs [--url ...]
const fs = require('fs')
const path = require('path')
const { abrirApp, navegador, fotosDistintas, placa, SALIDA, comprobar } = require('./comun.cjs')
const AUTO = placa('MCW0516'), DOS = placa('PJT512'), MOTO = placa('JQ051K') // en vivo: reales de referencias/privado/placas.json


;(async () => {
  const app = await abrirApp()
  const pagina = app.url.replace(/\/?$/, '/') + 'catalogo/'
  const { b, p, errores } = await navegador(pagina)
  p.on('dialog', (d) => d.accept()) // «¿Quitar esta foto para todo el equipo?»
  const { exigir, fallar, terminar } = comprobar('catalogo-casos', 30)
  const esperar = (f, arg, ms = 20000) => p.waitForFunction(f, { timeout: ms, polling: 200 }, arg).then(() => true, () => false)
  const hojas = () => p.$$eval('.hoja', (x) => x.length)
  const hojaDe = (placa) => p.evaluate((pl) => [...document.querySelectorAll('.h-ficha:not(.h-galeria)')].find((h) => h.textContent.includes(pl))?.textContent ?? '', placa)
  const abrir = (placa) => p.evaluate((pl) => [...document.querySelectorAll('.item-resumen')].find((x) => x.textContent.includes(pl)).click(), placa)
  const subir = async (placa, n) => {
    await abrir(placa)
    const input = await p.waitForSelector('.item-inventario.abierta .gestor-fotos input[type=file]')
    await input.uploadFile(...(await fotosDistintas(p, n))) // distintas: el servidor no guarda dos veces la misma
    const ok = await esperar((m) => document.querySelectorAll('.item-inventario.abierta .miniaturas li').length === m, n, 60000)
    await abrir(placa) // cerrar
    return ok
  }
  const sinDesbordes = () => p.$$eval('.hoja', (x) => x.flatMap((h, i) => {
    const limite = (h.querySelector('.h-pie, .h-llamada') ?? h).getBoundingClientRect().top
    return [...h.querySelectorAll('.h-cuerpo > *, .h-portada > :not(.h-agua):not(.h-llamada)')].filter((e) => e.getBoundingClientRect().bottom > limite + 1).map(() => i + 1)
  }))

  try {
    // Placas conocidas por línea: con una placa ya consultada en el teléfono, al escribir «TS» se ofrece y se completa
    await p.evaluate(() => localStorage.setItem('ap.placas', JSON.stringify([{ placa: 'TST4567', fecha: new Date().toISOString(), resumen: 'Kia Rio 2016', resultado: { resumen: '', hallazgos: [], avisos: [], fuentes: [] } }])))
    await p.reload({ waitUntil: 'networkidle0' })
    await p.type('#lista-placas', 'ts')
    const chip = await p.$$eval('.sugerencias-linea .chip', (x) => x.map((e) => e.textContent))
    exigir(chip.length === 1 && chip[0].includes('TST4567') && chip[0].includes('Kia Rio'), `sugiere la placa conocida para la línea (${chip.join(' | ')})`)
    await p.click('.sugerencias-linea .chip')
    await p.waitForFunction(() => { const e = document.querySelector('#lista-placas'); return document.activeElement === e && e.value.endsWith('-> ') && e.selectionStart === e.value.length })
    await p.keyboard.type('4.200')
    const linea = await p.$eval('#lista-placas', (e) => e.value)
    exigir(linea === 'TST4567 -> 4.200', `al tocarla completa la línea y se sigue escribiendo el precio («${linea}»)`)
    await p.$eval('#lista-placas', (e) => e.select())
    await p.keyboard.press('Backspace')
    await p.evaluate(() => localStorage.removeItem('ap.placas'))
    await p.reload({ waitUntil: 'networkidle0' })
    await p.type('#lista-placas', `${AUTO} -> 3.990\n${DOS} -> 2.800\n${MOTO} -> 1.250\nGSD5678 -> 6.500\nAAA0001 -> 999\nXXX0000 -> 500`)
    await p.evaluate(() => [...document.querySelectorAll('button')].find((x) => x.textContent.startsWith('Agregar 6')).click())
    exigir(await esperar(() => /vehículos? agregados? con|de \d+ placas consultadas/.test(document.body.textContent), null, 240000), '6 placas agregadas (una solo en la ATM, otra en ninguna fuente)')
    // El catálogo abre en «Carros» (CAT-08): la moto aparece al elegir «Todos», y con ella su ficha en el PDF
    const enCarros = await p.evaluate(() => ({ activa: document.querySelector('.pestana.activa[role="radio"]')?.textContent.trim() ?? '', items: [...document.querySelectorAll('.item-resumen')].map((x) => x.textContent) }))
    exigir(enCarros.activa.startsWith('Carros') && enCarros.items.length === 5 && !enCarros.items.some((x) => x.includes(MOTO)), `abre en «Carros»: 5 vehículos sin la moto (${enCarros.activa} · ${enCarros.items.length})`)
    await p.evaluate(() => [...document.querySelectorAll('.pestana[role="radio"]')].find((e) => e.textContent.trim().startsWith('Todos')).click())
    await esperar(() => document.querySelectorAll('.item-resumen').length === 6 && document.querySelectorAll('.hoja').length === 7, null, 10000)

    // Sin ninguna foto: portada + 5 fichas, todas con el recuadro «Pide fotos»
    exigir((await hojas()) === 7, 'sin fotos: portada + 6 fichas, sin hojas de fotos')
    exigir((await p.$$('.h-foto.sin-foto')).length === 6, 'sin fotos: las 6 fichas muestran el recuadro de la marca y el año')
    const soloAtm = await hojaDe('AAA0001')
    exigir(soloAtm.includes('Modelo160J') && soloAtm.includes('El SRI no tiene datos de esta placa') && !soloAtm.includes('Verificado en'), 'solo ATM: ficha con sus datos, sin deudas inventadas ni sello de verificación')
    const inexistente = await hojaDe('XXX0000')
    exigir(inexistente.includes('Las fuentes oficiales no tienen datos de la placa XXX0000') && inexistente.includes('El SRI no tiene datos de esta placa'), 'placa sin datos: lo dice con claridad (sin casillas vacías)')
    exigir(inexistente.includes('VehículoXXX0000'), 'placa sin datos: el recuadro muestra la placa en vez de quedar vacío')
    exigir((await p.evaluate(() => document.querySelector('.h-indice').textContent)).includes('Placa XXX0000'), 'placa sin datos: en el índice aparece con su placa')

    // 1 foto (solo principal), 2 fotos (1 en su hoja), 14 fotos (12 en su hoja + aviso de la que falta)
    exigir(await subir(DOS, 1), `${DOS}: 1 foto subida`)
    exigir(await subir(MOTO, 2), `${MOTO}: 2 fotos subidas`)
    exigir(await subir('GSD5678', 14), 'GSD5678: 14 fotos subidas')
    exigir(await esperar(() => document.querySelectorAll('.h-galeria').length === 2), `hojas de fotos solo para los que tienen más de una (${MOTO} y GSD5678)`)
    exigir((await hojas()) === 9, 'portada + 6 fichas + 2 hojas de fotos')
    exigir(!(await hojaDe(DOS)).includes('en la hoja siguiente'), '1 foto: la ficha no promete otra hoja')
    exigir((await hojaDe(MOTO)).includes('+1 foto en la hoja siguiente'), '2 fotos: «+1 foto en la hoja siguiente» (singular)')
    const galeria = await p.evaluate(() => { const g = [...document.querySelectorAll('.h-galeria')].find((h) => h.textContent.includes('GSD5678')); return { fotos: g.querySelectorAll('figure').length, texto: g.textContent } })
    exigir(galeria.fotos === 12, '14 fotos: la hoja muestra 12 (la principal está en la ficha)')
    exigir(galeria.texto.includes('pide la otra foto'), '14 fotos: avisa la que no cupo («la otra foto»)')
    exigir(await esperar(() => { const l = [...document.querySelectorAll('.h-foto img, .h-galeria .h-fotos img')]; return l.length === 16 && l.every((i) => i.complete && i.naturalWidth > 0) }), 'las 16 fotos de las hojas cargaron (3 principales, 1 y 12 en las hojas de fotos)')
    const d1 = await sinDesbordes()
    exigir(!d1.length, `nada se sale de ninguna hoja${d1.length ? ` (hojas ${d1.join(', ')})` : ''}`)

    // Sin hoja de fotos
    const opcionGaleria = () => p.evaluate(() => [...document.querySelectorAll('.exportar label')].find((l) => l.textContent.includes('hoja de fotos')).querySelector('input').click())
    await opcionGaleria()
    exigir((await hojas()) === 7 && !(await p.$('.h-galeria')), 'opción sin hoja de fotos: vuelven a ser 7 hojas')
    exigir(!(await p.evaluate(() => document.querySelector('.vista-hojas').textContent.includes('en la hoja siguiente'))), 'sin hoja de fotos, ninguna ficha la menciona')
    await opcionGaleria()

    // Mi selección: dejar una foto de la moto FUERA de mi PDF (sigue en el catálogo) → su hoja de fotos desaparece; volver a incluirla
    await abrir(MOTO)
    await p.evaluate(() => document.querySelector('.item-inventario.abierta .miniaturas li button[aria-label="Dejar fuera de mi PDF"]').click())
    exigir(await esperar(() => document.querySelectorAll('.h-galeria').length === 1), `«Fuera de mi PDF»: ${MOTO} queda con una foto en el PDF y sin hoja de fotos`)
    exigir((await p.$$('.item-inventario.abierta .miniaturas li')).length === 2, 'la foto sigue en el catálogo del equipo (solo cambió mi PDF)')
    await p.evaluate(() => document.querySelector('.item-inventario.abierta .miniaturas li button[aria-label="Incluir en mi PDF"]').click())
    exigir(await esperar(() => document.querySelectorAll('.h-galeria').length === 2), 'al incluirla de nuevo vuelve su hoja de fotos')
    await abrir(MOTO)

    // Quitar todas las fotos de la moto: vuelve al recuadro y desaparece su hoja de fotos
    await abrir(MOTO)
    for (let i = 0; i < 2; i++) {
      await p.evaluate(() => document.querySelector('.item-inventario.abierta .miniaturas li button[aria-label="Quitar foto"]').click())
      if (!await esperar((n) => document.querySelectorAll('.item-inventario.abierta .miniaturas li').length === n, 1 - i)) throw new Error('la foto no se quitó')
    }
    exigir(await esperar(() => document.querySelectorAll('.h-galeria').length === 1), `sin fotos otra vez: ${MOTO} pierde su hoja de fotos`)
    exigir(await p.evaluate((m) => [...document.querySelectorAll('.h-ficha')].find((h) => h.textContent.includes(m)).querySelector('.h-foto').classList.contains('sin-foto'), MOTO), 'sin fotos otra vez: vuelve el recuadro de marca y año')

    // PDF real con la mezcla (portada + 6 fichas + 1 hoja de fotos), pedido con «Compartir» en un celular sin menú de compartir
    const cdp = await p.createCDPSession()
    const carpeta = fs.mkdtempSync(path.join(SALIDA, 'pdf-casos-'))
    await cdp.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: carpeta })
    await p.evaluate(() => { navigator.canShare = () => false; [...document.querySelectorAll('button')].find((x) => x.textContent === 'Compartir PDF').click() })
    if (!await esperar(() => /PDF descargado|No se pudo/.test(document.body.textContent), null, 180000)) throw new Error('el PDF no terminó en 3 minutos')
    for (let i = 0; i < 20 && !fs.readdirSync(carpeta).some((f) => f.endsWith('.pdf')); i++) await new Promise((r) => setTimeout(r, 250))
    const archivo = fs.readdirSync(carpeta).find((f) => f.endsWith('.pdf'))
    const txt = archivo ? fs.readFileSync(path.join(carpeta, archivo)).toString('latin1') : ''
    const nHojas = (txt.match(/\/Type \/Page\b/g) ?? []).length
    exigir(nHojas === 8, `PDF desde el celular (sin menú de compartir → se descarga): 8 hojas (archivo: ${archivo ?? 'ninguno'}, hojas: ${nHojas}, mensaje: ${await p.evaluate(() => (document.body.innerText.match(/.*(PDF|No se pudo).*/g) ?? []).slice(-4).join(' | '))})`)
    await p.setViewport({ width: 1000, height: 900, deviceScaleFactor: 1, isMobile: true, hasTouch: true })
    for (const [i, h] of (await p.$$('.hoja')).entries()) await h.screenshot({ path: path.join(SALIDA, `casos-hoja-${i + 1}.png`) })
    fs.rmSync(carpeta, { recursive: true, force: true })
    exigir(!errores.length, `sin errores de JavaScript${errores.length ? ': ' + errores.join(' | ') : ''}`)
  } catch (e) {
    fallar(e)
    await p.screenshot({ path: path.join(SALIDA, 'casos-error.png'), fullPage: true }).catch(() => {})
  } finally {
    await b.close()
    app.cerrar()
  }
  terminar()
})()
