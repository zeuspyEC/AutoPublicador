// Se ejecuta dentro de la página, solo en las pruebas: lo inyecta el monitor por el protocolo de Chrome. La app no lo contiene.
// Solo mira y avisa: cada llamada original sigue su curso igual.
(() => {
  const documento = crypto.randomUUID()
  const avisar = (tipo, d) => { try { window.__auditoria(JSON.stringify({ tipo, documento, tp: performance.timeOrigin + performance.now(), ...d })) } catch { /* sin monitor */ } }
  const placas = () => [...document.querySelectorAll('.item-inventario')].map((e) => (e.querySelector('.chapa')?.textContent ?? '?').replace(/\W/g, ''))
  window.__auditoriaLeer = () => ({ documento, placas: document.querySelector('.item-inventario') ? placas() : null, estado: document.readyState })
  avisar('documento', { ruta: location.pathname })
  addEventListener('click', (e) => {
    const b = e.target instanceof Element ? e.target.closest('button') : null
    if (!b) return
    const texto = b.textContent.trim().slice(0, 60)
    const control = /^Agregar \d/.test(texto) ? 'agregar' : b.closest('.editor-unidad') && texto.startsWith('Quitar del catálogo') ? 'quitar' : 'otro'
    const objetivo = control === 'agregar' ? (document.querySelector('#lista-placas')?.value.split('->')[0] ?? '').replace(/\W/g, '') : control === 'quitar' ? (b.closest('.item-inventario')?.querySelector('.chapa')?.textContent ?? '').replace(/\W/g, '') : null
    avisar('toque', { control, objetivo, texto, confiable: e.isTrusted })
  }, true)
  const poner = IDBObjectStore.prototype.put, borrar = IDBObjectStore.prototype.delete
  IDBObjectStore.prototype.put = function (v, ...r) { const q = poner.call(this, v, ...r); if (this.name === 'cola' && v?.id) avisar('anotada', { op: v.id, placa: v.placa, accion: v.tipo, enviada: !!v.enviada, rechazo: v.rechazo ? true : undefined }); return q }
  IDBObjectStore.prototype.delete = function (k) { const q = borrar.call(this, k); if (this.name === 'cola') avisar('retirada', { op: String(k) }); return q }
  let antes = ''
  new MutationObserver(() => {
    const l = placas(), x = l.join()
    if (x !== antes) { antes = x; avisar('lista', { placas: l }) }
  }).observe(document, { childList: true, subtree: true, characterData: true })
  addEventListener('error', (e) => { if (e.message) avisar('error', { texto: String(e.message).slice(0, 300) }) })
  addEventListener('unhandledrejection', (e) => avisar('error', { texto: 'promesa sin atender: ' + String(e.reason?.message ?? e.reason).slice(0, 280) }))
})()
