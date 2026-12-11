import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  isSafeSkinName,
  isSkinCacheFresh,
  isValidSkinPng,
  resolveSkin,
  skinCacheFileName,
  type SkinProvider,
} from '../../shared/skin'
import { launcherLog } from './launcher-log'
import { getUserDataRoot } from './paths'

interface SkinMeta {
  fetchedAt: number
  found: boolean
}

function cacheDir(): string {
  const dir = join(getUserDataRoot(), 'skins')
  mkdirSync(dir, { recursive: true })
  return dir
}

function toDataUrl(png: Uint8Array): string {
  return `data:image/png;base64,${Buffer.from(png).toString('base64')}`
}

/**
 * Returns the skin as a PNG data URL (so the renderer can crop the 8x8 head on a canvas
 * without cross-origin issues), or null when the player has no skin. Results are cached
 * on disk; a stale entry is reused if the network is down.
 */
export async function getSkinDataUrl(name: string, provider: SkinProvider): Promise<string | null> {
  if (!isSafeSkinName(name)) return null
  const base = join(cacheDir(), skinCacheFileName(provider, name))
  const pngPath = `${base}.png`
  const metaPath = `${base}.json`

  let meta: SkinMeta | null = null
  let cached: Uint8Array | null = null
  try {
    if (existsSync(metaPath)) meta = JSON.parse(readFileSync(metaPath, 'utf8')) as SkinMeta
    if (existsSync(pngPath)) {
      const bytes = new Uint8Array(readFileSync(pngPath))
      if (isValidSkinPng(bytes)) cached = bytes
    }
  } catch {
    meta = null
    cached = null
  }

  if (meta && isSkinCacheFresh(meta)) return cached ? toDataUrl(cached) : null

  const result = await resolveSkin(name, provider)
  if (result.status === 'found') {
    writeFileSync(pngPath, result.png)
    writeFileSync(metaPath, JSON.stringify({ fetchedAt: Date.now(), found: true } satisfies SkinMeta))
    launcherLog.info('Skin loaded', { name, source: result.source })
    return toDataUrl(result.png)
  }
  if (result.status === 'missing') {
    writeFileSync(metaPath, JSON.stringify({ fetchedAt: Date.now(), found: false } satisfies SkinMeta))
    launcherLog.info('No skin found', { name })
    return null
  }
  launcherLog.warn('Skin lookup failed, using cache if any', { name, error: result.error })
  return cached ? toDataUrl(cached) : null
}
