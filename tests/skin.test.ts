import { describe, expect, it, vi } from 'vitest'
import {
  isSafeSkinName,
  isSkinCacheFresh,
  isValidSkinPng,
  parseMojangSkinUrl,
  resolveSkin,
  SKIN_TTL_FOUND_MS,
  SKIN_TTL_MISSING_MS,
  skinCacheFileName,
} from '../shared/skin'

function png(width: number, height: number): Uint8Array {
  const b = new Uint8Array(33)
  b.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const v = new DataView(b.buffer)
  v.setUint32(8, 13)
  v.setUint32(12, 0x49484452)
  v.setUint32(16, width)
  v.setUint32(20, height)
  return b
}

const ok = (body: Uint8Array | object) =>
  body instanceof Uint8Array
    ? new Response(body as BodyInit, { status: 200 })
    : new Response(JSON.stringify(body), { status: 200 })

describe('skin helpers', () => {
  it('validates skin PNGs by signature and size', () => {
    expect(isValidSkinPng(png(64, 64))).toBe(true)
    expect(isValidSkinPng(png(64, 32))).toBe(true)
    expect(isValidSkinPng(png(128, 128))).toBe(false)
    expect(isValidSkinPng(new Uint8Array(40))).toBe(false)
    expect(isValidSkinPng(new TextEncoder().encode('<html>not a png at all......</html>'))).toBe(false)
  })

  it('accepts only safe nicknames', () => {
    expect(isSafeSkinName('Poligorn')).toBe(true)
    expect(isSafeSkinName('../etc')).toBe(false)
    expect(isSafeSkinName('')).toBe(false)
  })

  it('parses Mojang textures and forces https', () => {
    const value = Buffer.from(
      JSON.stringify({ textures: { SKIN: { url: 'http://textures.minecraft.net/texture/abc' } } }),
    ).toString('base64')
    const url = parseMojangSkinUrl({ properties: [{ name: 'textures', value }] })
    expect(url).toBe('https://textures.minecraft.net/texture/abc')
    expect(parseMojangSkinUrl({ properties: [] })).toBeNull()
    const evil = Buffer.from(
      JSON.stringify({ textures: { SKIN: { url: 'http://evil.example/x' } } }),
    ).toString('base64')
    expect(parseMojangSkinUrl({ properties: [{ name: 'textures', value: evil }] })).toBeNull()
  })

  it('cache TTL differs for found/missing', () => {
    const now = 1_000_000_000
    expect(isSkinCacheFresh({ fetchedAt: now - SKIN_TTL_FOUND_MS + 1, found: true }, now)).toBe(true)
    expect(isSkinCacheFresh({ fetchedAt: now - SKIN_TTL_MISSING_MS - 1, found: false }, now)).toBe(false)
    expect(skinCacheFileName('elyby', 'PoliGorn')).toBe('elyby-poligorn')
  })
})

describe('resolveSkin', () => {
  it('uses Ely.by first', async () => {
    const fetchImpl = vi.fn(async () => ok(png(64, 64))) as unknown as typeof fetch
    const r = await resolveSkin('Poligorn', 'elyby', { fetchImpl })
    expect(r.status).toBe('found')
    expect(r.status === 'found' && r.source).toBe('elyby')
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('falls back to Mojang when Ely.by has no skin', async () => {
    const value = Buffer.from(
      JSON.stringify({ textures: { SKIN: { url: 'http://textures.minecraft.net/texture/abc' } } }),
    ).toString('base64')
    const id = '069a79f444e94726a5befca90e38aaf5'
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input)
      if (url.includes('skinsystem.ely.by')) return new Response(null, { status: 404 })
      if (url.includes('api.mojang.com')) return ok({ id, name: 'Notch' })
      if (url.includes('sessionserver')) return ok({ properties: [{ name: 'textures', value }] })
      if (url.includes('textures.minecraft.net')) return ok(png(64, 64))
      throw new Error(`unexpected ${url}`)
    }) as unknown as typeof fetch
    const r = await resolveSkin('Notch', 'offline', { fetchImpl })
    expect(r.status === 'found' && r.source).toBe('mojang')
  })

  it('reports missing when every source says 404', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 404 })) as unknown as typeof fetch
    expect((await resolveSkin('Nobody', 'offline', { fetchImpl })).status).toBe('missing')
  })

  it('reports error (not missing) on network failure so it is not cached negatively', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new Error('fetch failed')
    }) as unknown as typeof fetch
    const r = await resolveSkin('Poligorn', 'elyby', { fetchImpl })
    expect(r.status).toBe('error')
  })

  it('ignores non-PNG bodies', async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) =>
      String(input).includes('skinsystem.ely.by')
        ? ok(new TextEncoder().encode('<html>captcha</html>'.padEnd(40)))
        : new Response(null, { status: 404 }),
    ) as unknown as typeof fetch
    expect((await resolveSkin('Poligorn', 'elyby', { fetchImpl })).status).toBe('missing')
  })

  it('rejects unsafe names without any request', async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch
    expect((await resolveSkin('../x', 'offline', { fetchImpl })).status).toBe('missing')
    expect(fetchImpl).not.toHaveBeenCalled()
  })
})
