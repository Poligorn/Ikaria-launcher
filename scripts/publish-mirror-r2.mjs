#!/usr/bin/env node
/**
 * Готовит и заливает на dl.mc-asi.online всё, что лаунчер умеет взять с зеркала:
 * Packwiz-сборки pack/dev и pack/stable, Java 21, Minecraft/NeoForge и файлы лаунчера.
 *
 * Основные URL не меняются. maven.ftb.dev не копируется.
 * Ключи читаются из окружения и из .env, в лог не печатаются.
 *
 *   node scripts/publish-mirror-r2.mjs --pack-dev <каталог> --pack-stable <каталог>
 *   node scripts/publish-mirror-r2.mjs --dry-run
 */
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import {
  downloadToFile,
  hashFile,
  loadRepoEnv,
  putFile,
  readUploadConfig,
} from './publish-pack-r2.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const MINECRAFT_HOSTS = new Set([
  'launchermeta.mojang.com',
  'piston-meta.mojang.com',
  'piston-data.mojang.com',
  'launcher.mojang.com',
  'libraries.minecraft.net',
  'resources.download.minecraft.net',
  'maven.neoforged.net',
])
const JAVA_TARGETS = [
  { os: 'windows', cpu: 'x64', ext: 'zip' },
  { os: 'windows', cpu: 'aarch64', ext: 'zip' },
  { os: 'linux', cpu: 'x64', ext: 'tar.gz' },
  { os: 'linux', cpu: 'aarch64', ext: 'tar.gz' },
  { os: 'mac', cpu: 'x64', ext: 'tar.gz' },
  { os: 'mac', cpu: 'aarch64', ext: 'tar.gz' },
]
const VERSION_MANIFEST = 'https://launchermeta.mojang.com/mc/game/version_manifest.json'
const NEOFORGE_MAVEN = 'https://maven.neoforged.net/releases'

export function javaMirrorKey(os, cpu, ext) {
  return `java/temurin-21-${os}-${cpu}.${ext}`
}

export function javaAdoptiumUrl(os, cpu) {
  return `https://api.adoptium.net/v3/binary/latest/21/ga/${os}/${cpu}/jdk/hotspot/normal/eclipse?project=jdk`
}

export function minecraftMirrorKey(url) {
  const parsed = new URL(url)
  if (!MINECRAFT_HOSTS.has(parsed.host)) return null
  return `minecraft/${parsed.host}${parsed.pathname}`
}

export function launcherArtifactNames(version) {
  return [
    `IkariaLauncher-${version}-win-portable.exe`,
    `IkariaLauncher-${version}-win-setup.exe`,
    `IkariaLauncher-${version}-linux.AppImage`,
    `IkariaLauncher-${version}-mac-arm64.dmg`,
    `IkariaLauncher-${version}-mac-x64.dmg`,
  ]
}

export function collectHttpUrls(value, into = new Set()) {
  if (typeof value === 'string') {
    if (/^https?:\/\//i.test(value)) into.add(value)
    return into
  }
  if (Array.isArray(value)) {
    for (const item of value) collectHttpUrls(item, into)
    return into
  }
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) collectHttpUrls(item, into)
  }
  return into
}

export function mavenPath(coord) {
  const [group, artifact, version, classifierExt] = String(coord).split(':')
  if (!group || !artifact || !version) return null
  let classifier = ''
  let ext = 'jar'
  if (classifierExt) {
    const at = classifierExt.split('@')
    if (at.length === 2) {
      classifier = at[0] ? `-${at[0]}` : ''
      ext = at[1] || 'jar'
    } else {
      classifier = `-${classifierExt}`
    }
  }
  return `${group.replace(/\./g, '/')}/${artifact}/${version}/${artifact}-${version}${classifier}.${ext}`
}

export function mavenUrl(coord, repo = NEOFORGE_MAVEN) {
  const path = mavenPath(coord)
  return path ? `${repo.replace(/\/+$/, '')}/${path}` : null
}

export function collectMavenCoords(value, into = new Set()) {
  if (typeof value === 'string' && /^\[[^\]]+\]$/.test(value)) {
    into.add(value.slice(1, -1))
    return into
  }
  if (Array.isArray(value)) {
    for (const item of value) collectMavenCoords(item, into)
    return into
  }
  if (value && typeof value === 'object') {
    if (typeof value.name === 'string' && value.name.includes(':')) into.add(value.name)
    if (typeof value.jar === 'string' && value.jar.includes(':')) into.add(value.jar)
    if (Array.isArray(value.classpath)) {
      for (const item of value.classpath) {
        if (typeof item === 'string' && item.includes(':')) into.add(item)
      }
    }
    for (const item of Object.values(value)) collectMavenCoords(item, into)
  }
  return into
}

export function readPackVersions(packToml) {
  const minecraft = packToml.match(/^\s*minecraft\s*=\s*"([^"]+)"/m)
  const neoforge = packToml.match(/^\s*neoforge\s*=\s*"([^"]+)"/m)
  if (!minecraft || !neoforge) throw new Error('pack.toml: нет versions.minecraft / versions.neoforge')
  return { minecraft: minecraft[1], neoforge: neoforge[1] }
}

function argValue(name) {
  const index = process.argv.indexOf(name)
  if (index < 0) return undefined
  const value = process.argv[index + 1]
  if (!value || value.startsWith('--')) throw new Error(`У флага ${name} нет значения`)
  return value
}

function hasFlag(name) {
  return process.argv.includes(name)
}

function helpText() {
  return `Публикация зеркала dl.mc-asi.online.

  node scripts/publish-mirror-r2.mjs [--pack-dev <каталог>] [--pack-stable <каталог>] [--dist dist] [--dry-run] [--allow-missing]

Без --pack-dev / --pack-stable клонирует Poligorn/MC-Ikaria (ветки dev и main) в .cache/.
Ключи: CLOUDFLARE_R2_ACCESS_KEY_ID, CLOUDFLARE_R2_SECRET_ACCESS_KEY, CLOUDFLARE_R2_ENDPOINT.`
}

async function mapPool(items, concurrency, worker) {
  const results = new Array(items.length)
  let next = 0
  const runners = Array.from({ length: Math.max(1, Math.min(concurrency, items.length || 1)) }, async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await worker(items[index], index)
    }
  })
  await Promise.all(runners)
  return results
}

function run(command, args, cwd = ROOT) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: 'inherit' })
    child.on('error', reject)
    child.on('exit', (code) => {
      if (code === 0) resolve()
      else reject(new Error(`${command} ${args.join(' ')}: код ${code}`))
    })
  })
}

async function ensurePackDir(explicit, branch, cacheName) {
  if (explicit) return explicit
  const dest = join(ROOT, '.cache', cacheName)
  if (existsSync(join(dest, 'pack.toml'))) return dest
  await mkdir(join(ROOT, '.cache'), { recursive: true })
  await rm(dest, { recursive: true, force: true })
  await run('git', ['clone', '--depth', '1', '--branch', branch, 'https://github.com/Poligorn/MC-Ikaria.git', dest])
  return dest
}

async function fetchJson(url) {
  const response = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(120_000) })
  if (!response.ok) throw new Error(`HTTP ${response.status} ${url}`)
  return response.json()
}

async function unzipText(zipPath, entry) {
  const { execFile } = await import('node:child_process')
  const { promisify } = await import('node:util')
  const { stdout } = await promisify(execFile)('unzip', ['-p', zipPath, entry], { maxBuffer: 20_000_000 })
  return stdout
}

async function collectMinecraftUrls(minecraft, neoforge, workDir) {
  const urls = new Set([VERSION_MANIFEST])
  const manifest = await fetchJson(VERSION_MANIFEST)
  const meta = (manifest.versions || []).find((item) => item.id === minecraft)
  if (!meta?.url) throw new Error(`В манифесте Mojang нет версии ${minecraft}`)
  urls.add(meta.url)
  const version = await fetchJson(meta.url)
  collectHttpUrls(version, urls)
  if (version.assetIndex?.url) {
    const assets = await fetchJson(version.assetIndex.url)
    for (const object of Object.values(assets.objects || {})) {
      if (!object?.hash) continue
      urls.add(`https://resources.download.minecraft.net/${object.hash.slice(0, 2)}/${object.hash}`)
    }
  }

  const installerUrl = `${NEOFORGE_MAVEN}/net/neoforged/neoforge/${neoforge}/neoforge-${neoforge}-installer.jar`
  const universalUrl = `${NEOFORGE_MAVEN}/net/neoforged/neoforge/${neoforge}/neoforge-${neoforge}-universal.jar`
  urls.add(installerUrl)
  urls.add(universalUrl)
  const installerPath = join(workDir, 'neoforge-installer.jar')
  await downloadToFile(installerUrl, installerPath)
  const profile = JSON.parse(await unzipText(installerPath, 'install_profile.json'))
  const neoVersion = JSON.parse(await unzipText(installerPath, 'version.json'))
  collectHttpUrls(profile, urls)
  collectHttpUrls(neoVersion, urls)
  const known = new Set()
  for (const lib of [...(profile.libraries || []), ...(neoVersion.libraries || [])]) {
    if (lib?.name && lib?.downloads?.artifact?.url) known.add(lib.name)
  }
  for (const coord of [...collectMavenCoords(profile), ...collectMavenCoords(neoVersion)]) {
    if (known.has(coord)) continue
    const url = mavenUrl(coord)
    if (url) urls.add(url)
  }
  return [...urls].filter((url) => minecraftMirrorKey(url))
}

async function downloadMinecraftFile(url, dest) {
  try {
    await downloadToFile(url, dest)
  } catch (err) {
    const parsed = new URL(url)
    if (parsed.host !== 'maven.neoforged.net' || !parsed.pathname.startsWith('/releases/')) throw err
    const fallback = `https://libraries.minecraft.net${parsed.pathname.slice('/releases'.length)}`
    await downloadToFile(fallback, dest)
  }
}

async function uploadLocalFile(config, key, filePath, dryRun) {
  if (dryRun) {
    console.log(`план ${key}`)
    return
  }
  const sha256 = (await hashFile(filePath, ['sha256'])).sha256
  const cacheControl = await putFile(config, key, filePath, sha256)
  console.log(`${key} ${cacheControl}`)
}

async function publishPack(packDir, prefix, dryRun) {
  const args = ['scripts/publish-pack-r2.mjs', '--pack', packDir, '--prefix', prefix]
  if (dryRun) args.push('--dry-run')
  await run(process.execPath, args)
}

async function main() {
  if (hasFlag('--help') || hasFlag('-h')) {
    console.log(helpText())
    return
  }
  const dryRun = hasFlag('--dry-run')
  const allowMissing = hasFlag('--allow-missing')
  const env = await loadRepoEnv()
  const config = dryRun
    ? { publicBase: (env.R2_PUBLIC_BASE || 'https://dl.mc-asi.online').replace(/\/+$/, '') }
    : readUploadConfig(env)
  const pkg = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'))
  const distDir = argValue('--dist') || join(ROOT, 'dist')
  const packDev = await ensurePackDir(argValue('--pack-dev') || env.PACK_DEV_DIR, 'dev', 'MC-Ikaria-dev')
  const packStable = await ensurePackDir(argValue('--pack-stable') || env.PACK_STABLE_DIR, 'main', 'MC-Ikaria-main')
  const versions = readPackVersions(await readFile(join(packDev, 'pack.toml'), 'utf8'))
  const workDir = join(tmpdir(), `ikaria-mirror-${process.pid}`)
  await mkdir(workDir, { recursive: true })

  try {
    console.log(`Лаунчер ${pkg.version}, Minecraft ${versions.minecraft}, NeoForge ${versions.neoforge}`)
    await publishPack(packDev, 'pack/dev', dryRun)
    await publishPack(packStable, 'pack/stable', dryRun)

    for (const target of JAVA_TARGETS) {
      const key = javaMirrorKey(target.os, target.cpu, target.ext)
      const dest = join(workDir, key)
      if (dryRun) {
        console.log(`план ${key} ← ${javaAdoptiumUrl(target.os, target.cpu)}`)
        continue
      }
      await downloadToFile(javaAdoptiumUrl(target.os, target.cpu), dest)
      await uploadLocalFile(config, key, dest, false)
    }

    const minecraftUrls = await collectMinecraftUrls(versions.minecraft, versions.neoforge, workDir)
    console.log(`Minecraft/NeoForge файлов: ${minecraftUrls.length}`)
    await mapPool(minecraftUrls, 8, async (url) => {
      const key = minecraftMirrorKey(url)
      const dest = join(workDir, key)
      if (dryRun) return
      await downloadMinecraftFile(url, dest)
      await uploadLocalFile(config, key, dest, false)
    })

    const missing = []
    for (const name of launcherArtifactNames(pkg.version)) {
      const filePath = join(distDir, name)
      try {
        await stat(filePath)
      } catch {
        missing.push(name)
        continue
      }
      await uploadLocalFile(config, `launcher/${name}`, filePath, dryRun)
    }
    const newsPath = join(ROOT, 'public', 'news.json')
    await uploadLocalFile(config, 'launcher/news.json', newsPath, dryRun)

    if (missing.length) {
      const message = `Нет файлов лаунчера в ${distDir}: ${missing.join(', ')}`
      if (!allowMissing && !dryRun) throw new Error(message)
      console.log(message)
    }
    console.log(dryRun ? 'Сухой прогон: заливка пропущена.' : `Готово. Зеркало: ${config.publicBase}`)
  } finally {
    await rm(workDir, { recursive: true, force: true })
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err) => {
    console.error(err instanceof Error ? err.message : err)
    process.exitCode = 1
  })
}
