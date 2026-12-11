import { describe, expect, it, vi } from 'vitest'
import { createElybyProfile, createOfflineProfile, validateNickname } from '../shared/auth'

describe('offline profiles', () => {
  it('validates nicknames', () => {
    expect(validateNickname('Ab_1')).toBe(true)
    expect(validateNickname('ab')).toBe(false)
    expect(validateNickname('этонелатиница')).toBe(false)
    expect(validateNickname('a'.repeat(17))).toBe(false)
  })

  it('creates offline profile with stable uuid-like id', () => {
    const p = createOfflineProfile('Poligorn')
    expect(p.name).toBe('Poligorn')
    expect(p.provider).toBe('offline')
    expect(p.id).toMatch(/^[0-9a-f-]{32,36}$/i)
    expect(p.accessToken).toBeTruthy()
  })
})

describe('ely.by profile creation', () => {
  it('posts to authserver and maps profile', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: true,
      json: async () => ({
        accessToken: 'tok',
        clientToken: 'cli',
        selectedProfile: { id: 'abcd', name: 'ElyPlayer' },
      }),
    })) as unknown as typeof fetch

    const p = await createElybyProfile({ username: 'u', password: 'p' }, fetchImpl)
    expect(p.provider).toBe('elyby')
    expect(p.name).toBe('ElyPlayer')
    expect(p.accessToken).toBe('tok')
    expect(fetchImpl).toHaveBeenCalled()
  })

  it('throws on auth failure', async () => {
    const fetchImpl = vi.fn(async () => ({
      ok: false,
      status: 403,
      text: async () => 'nope',
    })) as unknown as typeof fetch
    await expect(createElybyProfile({ username: 'u', password: 'bad' }, fetchImpl)).rejects.toThrow(/Ely\.by/)
  })
})
