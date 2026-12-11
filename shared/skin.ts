/**
 * Skin lookup for the profile avatar.
 *
 * Sources (in order): Ely.by skin system, then Mojang (only for non-Ely.by profiles
 * is Mojang a *fallback*; Ely.by accounts also fall back to it, so a nick that exists
 * only on Mojang still gets a face). Pure helpers + a fetch-injectable resolver so
 * everything is unit-testable without Electron or network.
 */

export type SkinProvider = 'offline' | 'elyby'

export const ELYBY_SKIN_URL = 'https://skinsystem.ely.by/skins'
export const MOJANG_PROFILE_LOOKUP = 'https://api.mojang.com/users/profiles/minecraft'
export const MOJANG_SESSION_PROFILE = 'https://sessionserver.mojang.com/session/minecraft/profile'

/** Face and hat-overlay regions (x, y, w, h) in a 64x64 / 64x32 skin texture. */
export const SKIN_FACE_RECT = { x: 8, y: 8, w: 8, h: 8 } as const
export const SKIN_HAT_RECT = { x: 40, y: 8, w: 8, h: 8 } as const

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
const MAX_SKIN_BYTES = 256 * 1024
const DEFAULT_TIMEOUT_MS = 8000

export function isSafeSkinName(name: string): boolean {
  return /^[A-Za-z0-9_]{1,32}$/.test(name)
}

/** True for a PNG with a valid skin size (64x64 modern or 64x32 legacy). */
export function isValidSkinPng(bytes: Uint8Array): boolean {
  if (bytes.length < 24 || bytes.length > MAX_SKIN_BYTES) return false
  for (let i = 0; i < PNG_SIGNATURE.length; i += 1) {
    if (bytes[i] !== PNG_SIGNATURE[i]) return false
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  // IHDR starts at byte 8 (length) / 12 (type); width at 16, height at 20.
  if (view.getUint32(12) !== 0x49484452) return false
  const width = view.getUint32(16)
  const height = view.getUint32(20)
  return width === 64 && (height === 64 || height === 32)
}

/** Extract the SKIN texture URL from a Mojang session-server profile response. */
export function parseMojangSkinUrl(profile: unknown): string | null {
  const props = (profile as { properties?: Array<{ name?: string; value?: string }> } | null)
    ?.properties
  const textures = props?.find((p) => p.name === 'textures')?.value
  if (!textures) return null
  try {
    const decoded = JSON.parse(Buffer.from(textures, 'base64').toString('utf8')) as {
      textures?: { SKIN?: { url?: string } }
    }
    const url = decoded.textures?.SKIN?.url
    if (!url) return null
    // Mojang returns http://textures.minecraft.net/...; force https (CSP / ATS friendly).
    const parsed = new URL(url)
    if (!/(^|\.)minecraft\.net$/.test(parsed.hostname)) return null
    parsed.protocol = 'https:'
    return parsed.toString()
  } catch {
    return null
  }
}

export interface SkinFetchOptions {
  fetchImpl?: typeof fetch
  timeoutMs?: number
}

function withTimeout(ms: number): AbortSignal {
  return AbortSignal.timeout(ms)
}

async function fetchPng(url: string, opts: Required<SkinFetchOptions>): Promise<Uint8Array | null> {
  const res = await opts.fetchImpl(url, { signal: withTimeout(opts.timeoutMs), redirect: 'follow' })
  if (res.status === 404 || res.status === 204) return null
  if (!res.ok) throw new Error(`HTTP ${res.status}`)
  const bytes = new Uint8Array(await res.arrayBuffer())
  return isValidSkinPng(bytes) ? bytes : null
}

async function fetchElybySkin(name: string, o: Required<SkinFetchOptions>) {
  return fetchPng(`${ELYBY_SKIN_URL}/${encodeURIComponent(name)}.png`, o)
}

async function fetchMojangSkin(name: string, o: Required<SkinFetchOptions>) {
  const lookup = await o.fetchImpl(`${MOJANG_PROFILE_LOOKUP}/${encodeURIComponent(name)}`, {
    signal: withTimeout(o.timeoutMs),
  })
  if (lookup.status === 404 || lookup.status === 204) return null
  if (!lookup.ok) throw new Error(`HTTP ${lookup.status}`)
  const { id } = (await lookup.json()) as { id?: string }
  if (!id || !/^[0-9a-f]{32}$/i.test(id)) return null

  const session = await o.fetchImpl(`${MOJANG_SESSION_PROFILE}/${id}`, {
    signal: withTimeout(o.timeoutMs),
  })
  if (session.status === 404 || session.status === 204) return null
  if (!session.ok) throw new Error(`HTTP ${session.status}`)
  const url = parseMojangSkinUrl(await session.json())
  return url ? fetchPng(url, o) : null
}

export type SkinResult =
  | { status: 'found'; png: Uint8Array; source: 'elyby' | 'mojang' }
  /** Every source answered "no skin" — safe to cache negatively. */
  | { status: 'missing' }
  /** At least one source failed (network/rate limit) and none found a skin. */
  | { status: 'error'; error: string }

/**
 * Resolve a player's skin PNG. Ely.by first, then Mojang. Never throws.
 * `missing` means all sources definitively had nothing; `error` means we could not tell.
 */
export async function resolveSkin(
  name: string,
  _provider: SkinProvider,
  options: SkinFetchOptions = {},
): Promise<SkinResult> {
  if (!isSafeSkinName(name)) return { status: 'missing' }
  const o: Required<SkinFetchOptions> = {
    fetchImpl: options.fetchImpl ?? fetch,
    timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
  }
  let lastError: string | null = null
  const sources: Array<['elyby' | 'mojang', () => Promise<Uint8Array | null>]> = [
    ['elyby', () => fetchElybySkin(name, o)],
    ['mojang', () => fetchMojangSkin(name, o)],
  ]
  for (const [source, run] of sources) {
    try {
      const png = await run()
      if (png) return { status: 'found', png, source }
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err)
    }
  }
  return lastError ? { status: 'error', error: lastError } : { status: 'missing' }
}

export const SKIN_TTL_FOUND_MS = 6 * 60 * 60 * 1000
export const SKIN_TTL_MISSING_MS = 30 * 60 * 1000

export function skinCacheFileName(provider: SkinProvider, name: string): string {
  return `${provider}-${name.toLowerCase()}`
}

export function isSkinCacheFresh(
  meta: { fetchedAt: number; found: boolean },
  now = Date.now(),
): boolean {
  const ttl = meta.found ? SKIN_TTL_FOUND_MS : SKIN_TTL_MISSING_MS
  return now - meta.fetchedAt < ttl
}
