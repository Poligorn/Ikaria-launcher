import { offline } from '@xmcl/user'
import { NICKNAME_RE, type AuthProvider, type PlayerProfile } from './types'

export function validateNickname(name: string): boolean {
  return NICKNAME_RE.test(name)
}

export function createOfflineProfile(nickname: string): PlayerProfile {
  if (!validateNickname(nickname)) {
    throw new Error('Ник должен быть 3–16 символов: A–Z, a–z, 0–9, _')
  }
  const user = offline(nickname)
  return {
    id: user.selectedProfile.id,
    name: user.selectedProfile.name,
    provider: 'offline',
    accessToken: user.accessToken,
    clientToken: user.clientToken,
  }
}

/** Ely.by authlib-injector API root. */
export const ELYBY_AUTHLIB_ROOT = 'https://account.ely.by/api/authlib-injector'
export const ELYBY_AUTH_SERVER = 'https://authserver.ely.by/auth'

export interface ElybyCredentials {
  username: string
  password: string
  clientToken?: string
}

/**
 * Authenticate against Ely.by Yggdrasil endpoints.
 * Uses fetch so it works in both Node and tests without pulling Electron.
 */
export async function createElybyProfile(
  credentials: ElybyCredentials,
  fetchImpl: typeof fetch = fetch,
): Promise<PlayerProfile> {
  const clientToken = credentials.clientToken ?? crypto.randomUUID().replace(/-/g, '')
  const res = await fetchImpl(`${ELYBY_AUTH_SERVER}/authenticate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      agent: { name: 'Minecraft', version: 1 },
      username: credentials.username,
      password: credentials.password,
      clientToken,
      requestUser: true,
    }),
  })
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`Ely.by: вход не удался (${res.status}) ${text.slice(0, 200)}`)
  }
  const data = (await res.json()) as {
    accessToken: string
    clientToken: string
    selectedProfile?: { id: string; name: string }
    availableProfiles?: Array<{ id: string; name: string }>
  }
  const profile = data.selectedProfile ?? data.availableProfiles?.[0]
  if (!profile) {
    throw new Error('Ely.by: профиль не найден')
  }
  return {
    id: profile.id,
    name: profile.name,
    provider: 'elyby',
    accessToken: data.accessToken,
    clientToken: data.clientToken,
  }
}

export function providerBadge(provider: AuthProvider): string {
  return provider === 'elyby' ? 'ELY.BY' : 'OFFLINE'
}
