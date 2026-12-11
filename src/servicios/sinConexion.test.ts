import { describe, expect, it } from 'vitest'
import { fotosVigentes } from './sinConexion'

const a = 'a'.repeat(32), b = 'b'.repeat(32)
describe('fotos vigentes (qué copias guardadas se conservan)', () => {
  it('junta los identificadores de las fotos del servidor, con o sin tamaño', () => {
    expect(fotosVigentes([`https://s.ejemplo/fotos/TST1001/${a}.jpg`, `https://s.ejemplo/fotos/TST1002/${b}.jpg?lado=360`]))
      .toEqual({ origen: 'https://s.ejemplo', ids: [a, b] })
  })
  it('las fotos que solo están en el teléfono no cuentan', () => {
    expect(fotosVigentes(['blob:https://app/1', `https://s.ejemplo/fotos/TST1001/${a}.jpg`])?.ids).toEqual([a])
  })
  it('sin fotos del servidor no se borra ninguna copia (podría ser una lectura incompleta)', () => {
    expect(fotosVigentes([])).toBeNull()
    expect(fotosVigentes(['blob:https://app/1'])).toBeNull()
  })
})
