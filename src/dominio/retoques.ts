// Retoques a mano que sobreviven a los cambios: se guarda el texto retocado y el texto generado sobre el que se retocó (base).
// Al cambiar un dato se aplica al retoque solo lo que cambió entre la base y el texto nuevo.
export interface Retoque { texto: string; base: string }
/** Plantillas elegidas y retoques de una publicación. Claves de los retoques: «t:id» (título) y «d:id» (descripción). */
export interface Seleccion { tituloId: string; descId: string; retoques: Record<string, Retoque> }
export const SELECCION_VACIA: Seleccion = { tituloId: '', descId: '', retoques: {} }

/** Parejas de posiciones iguales entre dos listas (subsecuencia común más larga). */
function parejas(a: string[], b: string[]): [number, number][] {
  const m = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0))
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) m[i][j] = a[i] === b[j] ? m[i + 1][j + 1] + 1 : Math.max(m[i + 1][j], m[i][j + 1])
  const r: [number, number][] = []
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i] === b[j]) r.push([i++, j++])
    else if (m[i + 1][j] >= m[i][j + 1]) i++
    else j++
  }
  return r
}

// Dentro de UNA línea se compara por palabras: un retoque en una línea no impide actualizar el resto de ella
const partir = (t: string): string[] => t.match(/\n|[^\s]+/g) ?? []
const unir = (p: string[]) => p.reduce((t, x) => t + (x === '\n' || !t || t.endsWith('\n') ? '' : ' ') + x, '')
const palabras = (l: string) => new Set(l.toLowerCase().match(/[\p{L}\p{N}$.]+/gu) ?? [])
/** Parecido entre dos líneas (palabras en común): sirve para reconocer una línea generada que el vendedor retocó. */
function parecido(a: string, b: string): number {
  const x = palabras(a), y = palabras(b)
  if (!x.size || !y.size) return 0
  let comunes = 0
  for (const w of x) if (y.has(w)) comunes++
  // Cuánto de la línea generada sigue en la retocada (lo que el vendedor agregó no la hace «distinta»); a igualdad, la más parecida
  return comunes / x.size + 0.01 * (comunes / Math.max(x.size, y.size))
}

/**
 * Aplica al retoque los cambios base → nuevo, LÍNEA POR LÍNEA: las líneas que el vendedor escribió a mano se quedan
 * enteras, en su lugar y en su propia línea (nunca se pegan a otra); las líneas generadas sin tocar toman el dato nuevo;
 * en una línea generada que el vendedor retocó, se cambia solo el dato (por palabras). Si borró una línea, se respeta.
 */
export function aplicarCambios(r: Retoque, nuevo: string): string {
  if (r.base === nuevo) return r.texto
  if (![r.base, nuevo, r.texto].some((t) => t.includes('\n'))) return aplicarPalabras(r, nuevo) // títulos: una sola línea
  const B = r.base.split('\n'), N = nuevo.split('\n'), R = r.texto.split('\n')
  const exacta = new Map(parejas(B, R)) // línea base → misma línea en el retoque
  const usadas = new Set(exacta.values())
  const retocada = new Map<number, number>()
  const ancla = (k: number) => exacta.get(k) ?? retocada.get(k)
  // Líneas generadas que el vendedor retocó: la más parecida entre las líneas vecinas que sí coinciden
  for (let b = 0; b < B.length; b++) {
    if (exacta.has(b) || !B[b].trim()) continue
    let lo = -1, hi = R.length
    for (let k = b - 1; k >= 0; k--) if (exacta.has(k)) { lo = exacta.get(k)!; break }
    for (let k = b + 1; k < B.length; k++) if (exacta.has(k)) { hi = exacta.get(k)!; break }
    let mejor = -1, puntos = 0.5
    for (let j = lo + 1; j < hi; j++) if (!usadas.has(j)) { const s = parecido(B[b], R[j]); if (s >= puntos) { puntos = s; mejor = j } }
    if (mejor >= 0) { retocada.set(b, mejor); usadas.add(mejor) }
  }
  const salida: (string | null)[] = [...R]
  const antesDe = new Map<number, string[]>() // posición del retoque → líneas nuevas que van justo antes
  const meter = (pos: number, ls: string[]) => antesDe.set(pos, [...(antesDe.get(pos) ?? []), ...ls])
  const iguales = [...parejas(B, N), [B.length, N.length] as [number, number]]
  let pb = 0, pn = 0
  for (const [b, n] of iguales) {
    if (b > pb || n > pn) {
      const add = N.slice(pn, n)
      const presentes: number[] = []
      for (let k = pb; k < b; k++) if (ancla(k) !== undefined) presentes.push(k)
      if (!presentes.length) {
        // Líneas nuevas: van antes de la siguiente línea generada que sigue en su lugar, así lo que el vendedor escribió
        // a mano queda junto a la línea donde lo escribió. Si el vendedor borró las líneas viejas de este tramo, se respeta.
        if (pb === b || B.slice(pb, b).every((l) => !l.trim())) {
          let pos = -1
          for (let k = b; k < B.length; k++) { const a = ancla(k); if (a !== undefined) { pos = a; break } }
          if (pos < 0) { pos = R.length; for (let k = pb - 1; k >= 0; k--) { const a = ancla(k); if (a !== undefined) { pos = a + 1; break } } }
          meter(pos, add)
        }
      } else {
        presentes.forEach((k, i) => {
          const j = ancla(k)!
          if (i >= add.length) {
            // El dato ya no existe: la línea se quita; si el vendedor le había agregado algo, queda solo lo suyo
            const propio = exacta.has(k) ? '' : aplicarPalabras({ texto: R[j], base: B[k] }, '')
            salida[j] = /[\p{L}\p{N}]/u.test(propio) ? propio : null
            return
          }
          salida[j] = exacta.has(k) ? add[i] : aplicarPalabras({ texto: R[j], base: B[k] }, add[i])
        })
        if (add.length > presentes.length) meter(ancla(presentes.at(-1)!)! + 1, add.slice(presentes.length))
      }
    }
    pb = b + 1; pn = n + 1
  }
  const fuera: string[] = []
  for (let j = 0; j <= R.length; j++) { fuera.push(...(antesDe.get(j) ?? [])); if (j < R.length && salida[j] !== null) fuera.push(salida[j]!) }
  return fuera.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}

/** Por palabras (cada salto de línea es una más). Si un dato cambió donde se retocó, manda el dato nuevo. */
function aplicarPalabras(r: Retoque, nuevo: string): string {
  if (r.base === nuevo) return r.texto
  const base = partir(r.base), nue = partir(nuevo), ret = partir(r.texto)
  const enRet = new Map(parejas(base, ret)), iguales = [...parejas(base, nue), [base.length, nue.length] as [number, number]]
  const salida = [...ret]
  // Tramos distintos, del final al principio para no mover las posiciones pendientes
  const tramos: { b0: number; b1: number; add: string[] }[] = []
  let pb = 0, pn = 0
  for (const [b, n] of iguales) { if (b > pb || n > pn) tramos.push({ b0: pb, b1: b, add: nue.slice(pn, n) }); pb = b + 1; pn = n + 1 }
  for (const { b0, b1, add } of tramos.reverse()) {
    let antes = -1, despues = ret.length
    for (let k = b0 - 1; k >= 0; k--) if (enRet.has(k)) { antes = enRet.get(k)!; break }
    for (let k = b1; k < base.length; k++) if (enRet.has(k)) { despues = enRet.get(k)!; break }
    const quedan = []
    for (let k = b0; k < b1; k++) if (enRet.has(k)) quedan.push(enRet.get(k)!)
    if (quedan.length) salida.splice(quedan[0], quedan[quedan.length - 1] - quedan[0] + 1, ...add)
    else if (b0 === b1) salida.splice(antes + 1, 0, ...add) // solo se agrega
    else if (despues - antes > 1) salida.splice(antes + 1, despues - antes - 1, ...add) // se retocó justo ese dato
    // si el vendedor borró ese tramo, se respeta
  }
  return unir(salida).replace(/\n{3,}/g, '\n\n').trim()
}
