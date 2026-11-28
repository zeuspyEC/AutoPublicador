// Fotos de los vehículos del catálogo: se guardan SOLO en este teléfono (IndexedDB), reducidas para que el PDF pese poco.
const BASE = 'ap-catalogo', ALMACEN = 'fotos'

function abrir(): Promise<IDBDatabase> {
  return new Promise((ok, mal) => {
    const r = indexedDB.open(BASE, 1)
    r.onupgradeneeded = () => r.result.createObjectStore(ALMACEN)
    r.onsuccess = () => ok(r.result)
    r.onerror = () => mal(r.error)
  })
}

async function operar<T>(modo: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await abrir()
  return new Promise((ok, mal) => {
    const t = db.transaction(ALMACEN, modo)
    const r = f(t.objectStore(ALMACEN))
    t.oncomplete = () => { ok(r.result as T); db.close() }
    t.onerror = () => { mal(t.error); db.close() }
  })
}

/** Reduce la foto (lado mayor 1400 px, JPEG) y la guarda con la placa como clave. */
export async function guardarFoto(placa: string, archivo: Blob): Promise<void> {
  const img = await createImageBitmap(archivo)
  const escala = Math.min(1, 1400 / Math.max(img.width, img.height))
  const c = document.createElement('canvas')
  c.width = Math.round(img.width * escala); c.height = Math.round(img.height * escala)
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height)
  const blob = await new Promise<Blob>((ok, mal) => c.toBlob((b) => (b ? ok(b) : mal(new Error('No se pudo leer la foto'))), 'image/jpeg', 0.85))
  await operar('readwrite', (s) => s.put(blob, placa))
}

export const leerFoto = (placa: string) => operar<Blob | undefined>('readonly', (s) => s.get(placa)).catch(() => undefined)
export const borrarFoto = (placa: string) => operar('readwrite', (s) => s.delete(placa)).catch(() => undefined)

/** La foto como data URL: así se dibuja igual en la vista previa y en el PDF. */
export async function fotoComoDato(placa: string): Promise<string | undefined> {
  const b = await leerFoto(placa)
  if (!b) return undefined
  return new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result)); r.onerror = () => ok(undefined); r.readAsDataURL(b) })
}
