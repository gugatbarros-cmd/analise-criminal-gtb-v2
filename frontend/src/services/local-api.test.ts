import { describe, expect, it } from 'vitest'
import { isRemoteAccess, localApiBase } from './local-api'

describe('endereço da API local', () => {
  it('usa a própria página quando servida pelo GTB e 127.0.0.1 no desenvolvimento', () => {
    expect(localApiBase({ origin: 'http://192.168.0.20:8000', port: '8000' })).toBe('http://192.168.0.20:8000')
    expect(localApiBase({ origin: 'http://127.0.0.1:5173', port: '5173' })).toBe('http://127.0.0.1:8000')
  })
  it('reconhece acesso de outro computador da rede', () => {
    expect(isRemoteAccess({ hostname: '192.168.0.20', port: '8000' })).toBe(true)
    expect(isRemoteAccess({ hostname: '127.0.0.1', port: '8000' })).toBe(false)
    expect(isRemoteAccess({ hostname: 'localhost', port: '8000' })).toBe(false)
    expect(isRemoteAccess({ hostname: '127.0.0.1', port: '5173' })).toBe(false)
  })
})
