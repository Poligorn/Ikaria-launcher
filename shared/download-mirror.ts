/**
 * Запасные адреса на dl.mc-asi.online.
 * Основные URL (GitHub, Adoptium, Modrinth, CurseForge) не меняются:
 * зеркало пробуется только если основной адрес не открылся.
 */

export const DOWNLOAD_MIRROR_ORIGIN = 'https://dl.mc-asi.online'

const PACK_SOURCES: Array<{ prefix: string; mirrorPrefix: string }> = [
  {
    prefix: 'https://raw.githubusercontent.com/Poligorn/MC-Ikaria/main/',
    mirrorPrefix: `${DOWNLOAD_MIRROR_ORIGIN}/pack/stable/`,
  },
  {
    prefix: 'https://raw.githubusercontent.com/Poligorn/MC-Ikaria/dev/',
    mirrorPrefix: `${DOWNLOAD_MIRROR_ORIGIN}/pack/dev/`,
  },
]

const NEWS_GITHUB = 'https://raw.githubusercontent.com/Poligorn/ikaria-launcher/main/public/news.json'
export const NEWS_MIRROR_URL = `${DOWNLOAD_MIRROR_ORIGIN}/launcher/news.json`

/** GitHub raw файл сборки → тот же путь на зеркале. Иначе null. */
export function mirrorUrlForPackFile(url: string): string | null {
  const clean = url.split('?')[0] ?? url
  for (const source of PACK_SOURCES) {
    if (clean.startsWith(source.prefix)) {
      return source.mirrorPrefix + clean.slice(source.prefix.length)
    }
  }
  return null
}

export function mirrorUrlForNews(url: string): string | null {
  const clean = url.split('?')[0] ?? url
  return clean === NEWS_GITHUB ? NEWS_MIRROR_URL : null
}

/** Имя файла релиза лаунчера → адрес на зеркале. */
export function mirrorUrlForLauncherFile(filename: string): string {
  return `${DOWNLOAD_MIRROR_ORIGIN}/launcher/${filename}`
}

export function mirrorUrlForLauncherDownload(url: string): string | null {
  try {
    const parsed = new URL(url)
    if (parsed.host !== 'github.com') return null
    const name = parsed.pathname.split('/').pop()
    if (!name || !name.startsWith('IkariaLauncher-')) return null
    return mirrorUrlForLauncherFile(name)
  } catch {
    return null
  }
}

export function javaMirrorUrl(os: string, cpu: string, archiveExt: string): string {
  return `${DOWNLOAD_MIRROR_ORIGIN}/java/temurin-21-${os}-${cpu}.${archiveExt}`
}

const MINECRAFT_HOSTS = new Set([
  'launchermeta.mojang.com',
  'piston-meta.mojang.com',
  'piston-data.mojang.com',
  'launcher.mojang.com',
  'libraries.minecraft.net',
  'resources.download.minecraft.net',
  'maven.neoforged.net',
])

/** Официальный файл Minecraft/NeoForge → копия на зеркале с тем же путём. */
export function mirrorUrlForMinecraft(url: string): string | null {
  try {
    const parsed = new URL(url)
    if (!MINECRAFT_HOSTS.has(parsed.host)) return null
    return `${DOWNLOAD_MIRROR_ORIGIN}/minecraft/${parsed.host}${parsed.pathname}`
  } catch {
    return null
  }
}

export const MINECRAFT_VERSION_MANIFEST_MIRROR =
  `${DOWNLOAD_MIRROR_ORIGIN}/minecraft/launchermeta.mojang.com/mc/game/version_manifest.json`
