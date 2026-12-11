import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import type { LauncherManifest } from '../../shared/types'

/** Public Discord application id for Rich Presence (not a secret). */
export const DEFAULT_DISCORD_APPLICATION_ID = '1557727891460988948'

const FALLBACK: LauncherManifest = {
  schemaVersion: 1,
  server: { host: 'mc-asi.online', port: 25565, name: 'Ikaria Online RU' },
  pack: {
    stable: 'https://raw.githubusercontent.com/Poligorn/MC-Ikaria/main/pack.toml',
    dev: 'https://raw.githubusercontent.com/Poligorn/MC-Ikaria/dev/pack.toml',
    defaultChannel: 'dev',
  },
  newsUrl: 'https://raw.githubusercontent.com/Poligorn/ikaria-launcher/main/public/news.json',
  minLauncherVersion: '0.1.0',
  latestLauncherVersion: '0.1.0',
  downloads: {},
  discord: {
    applicationId: DEFAULT_DISCORD_APPLICATION_ID,
  },
  links: {
    telegram: 'https://t.me/aeronautics_ikaria',
    discord: 'https://discord.gg/V3EeEhxYqg',
    wiki: 'https://poligorn.github.io/MC-Ikaria/',
  },
}

function readBundledManifest(): LauncherManifest {
  const candidates = [
    join(process.resourcesPath, 'launcher.json'),
    join(app.getAppPath(), 'public', 'launcher.json'),
    join(app.getAppPath(), 'launcher.json'),
  ]
  for (const path of candidates) {
    if (existsSync(path)) {
      try {
        return JSON.parse(readFileSync(path, 'utf8')) as LauncherManifest
      } catch {
        /* continue */
      }
    }
  }
  return FALLBACK
}

/**
 * A remote/bundled manifest with an empty discord.applicationId must not
 * disable Rich Presence: fall back to the bundled id, then the default.
 */
function withDiscordFallback(manifest: LauncherManifest): LauncherManifest {
  if (manifest.discord?.applicationId?.trim()) return manifest
  let bundledId = ''
  try {
    bundledId = readBundledManifest().discord?.applicationId?.trim() ?? ''
  } catch {
    bundledId = ''
  }
  return {
    ...manifest,
    discord: {
      ...manifest.discord,
      applicationId: bundledId || DEFAULT_DISCORD_APPLICATION_ID,
    },
  }
}

let cached: LauncherManifest = withDiscordFallback(readBundledManifest())

export function getManifest(): LauncherManifest {
  return cached
}

export async function refreshManifest(remoteUrl?: string): Promise<LauncherManifest> {
  const url = remoteUrl ?? process.env.IKARIA_MANIFEST_URL
  if (!url) {
    cached = withDiscordFallback(readBundledManifest())
    return cached
  }
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(8000) })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    cached = withDiscordFallback((await res.json()) as LauncherManifest)
    return cached
  } catch {
    cached = withDiscordFallback(readBundledManifest())
    return cached
  }
}

export function compareSemver(a: string, b: string): number {
  const pa = a.replace(/^v/, '').split('.').map((n) => Number(n) || 0)
  const pb = b.replace(/^v/, '').split('.').map((n) => Number(n) || 0)
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (d !== 0) return d > 0 ? 1 : -1
  }
  return 0
}
