import { createHash } from 'node:crypto'
import {
  createWriteStream,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import {
  diffPackFiles,
  isClientSyncPath,
  metafileTargetPath,
  parseIndexToml,
  parseMetaToml,
  parsePackToml,
  shouldPreserve,
} from '../../shared/packwiz'
import type { PackwizIndexEntry, PackwizMetaFile, PackwizPack } from '../../shared/types'
import { getInstalledMetaPath, getInstanceDir } from './paths'

export interface PackSyncProgress {
  label: string
  current: number
  total: number
  detail?: string
}

function baseUrlFromPackTomlUrl(packTomlUrl: string): string {
  return packTomlUrl.replace(/\/pack\.toml$/i, '/')
}

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, { redirect: 'follow' })
  if (!res.ok) throw new Error(`HTTP ${res.status} для ${url}`)
  return res.text()
}

async function hashFile(path: string, algo: string): Promise<string> {
  const hash = createHash(algo === 'sha1' ? 'sha1' : algo === 'sha512' ? 'sha512' : 'sha256')
  hash.update(readFileSync(path))
  return hash.digest('hex')
}

async function downloadToFile(url: string, dest: string): Promise<void> {
  mkdirSync(dirname(dest), { recursive: true })
  const tmp = `${dest}.part`
  const res = await fetch(url, { redirect: 'follow' })
  if (!res.ok || !res.body) {
    throw new Error(`Скачивание не удалось: ${url} (${res.status})`)
  }
  const nodeStream = Readable.fromWeb(res.body as import('node:stream/web').ReadableStream)
  await pipeline(nodeStream, createWriteStream(tmp))
  renameSync(tmp, dest)
}

function listLocalModJars(instanceDir: string): string[] {
  const modsDir = join(instanceDir, 'mods')
  if (!existsSync(modsDir)) return []
  return readdirSync(modsDir)
    .filter((f) => f.endsWith('.jar'))
    .map((f) => `mods/${f}`)
}

function resolveMetaDownloadUrl(meta: PackwizMetaFile): string {
  if (meta.download.url) return meta.download.url
  const cf = meta.update?.curseforge as { 'file-id'?: number } | undefined
  if (cf?.['file-id']) {
    const id = String(cf['file-id'])
    const a = id.slice(0, Math.max(0, id.length - 3)) || '0'
    const b = id.slice(-3).replace(/^0+/, '') || '0'
    // filename unknown in URL path for forgecdn when only metadata — require url in meta
    throw new Error(
      `Нет прямого URL для ${meta.filename} (CurseForge file ${cf['file-id']}, path ${a}/${b})`,
    )
  }
  throw new Error(`Нет URL загрузки для ${meta.filename}`)
}

export async function loadPack(packTomlUrl: string): Promise<{ pack: PackwizPack; baseUrl: string }> {
  const raw = await fetchText(packTomlUrl)
  const pack = parsePackToml(raw)
  return { pack, baseUrl: baseUrlFromPackTomlUrl(packTomlUrl) }
}

export async function loadIndex(baseUrl: string, pack: PackwizPack) {
  const indexUrl = new URL(pack.index.file, baseUrl).toString()
  const raw = await fetchText(indexUrl)
  return parseIndexToml(raw)
}

/**
 * Build the list of concrete files to place in the instance.
 * Metafiles (.pw.toml) expand to their jar targets with remote download URLs.
 */
export async function expandClientFiles(
  baseUrl: string,
  entries: PackwizIndexEntry[],
): Promise<
  Array<{
    entry: PackwizIndexEntry
    destRel: string
    source: { kind: 'pack' | 'remote'; url: string; hash: string; hashFormat: string }
  }>
> {
  const out: Array<{
    entry: PackwizIndexEntry
    destRel: string
    source: { kind: 'pack' | 'remote'; url: string; hash: string; hashFormat: string }
  }> = []

  for (const entry of entries) {
    if (!isClientSyncPath(entry.file)) continue
    if (entry.metafile) {
      const metaUrl = new URL(entry.file, baseUrl).toString()
      const meta = parseMetaToml(await fetchText(metaUrl))
      if (meta.side === 'server') continue
      const destRel = metafileTargetPath(entry.file, meta)
      out.push({
        entry: { ...entry, file: destRel, hash: meta.download.hash, hashFormat: meta.download.hashFormat },
        destRel,
        source: {
          kind: 'remote',
          url: resolveMetaDownloadUrl(meta),
          hash: meta.download.hash,
          hashFormat: meta.download.hashFormat,
        },
      })
    } else {
      out.push({
        entry,
        destRel: entry.file,
        source: {
          kind: 'pack',
          url: new URL(entry.file, baseUrl).toString(),
          hash: entry.hash,
          hashFormat: entry.hashFormat ?? 'sha256',
        },
      })
    }
  }
  return out
}

export async function syncPackwiz(options: {
  packTomlUrl: string
  gameDir?: string
  allowCustomMods?: boolean
  repair?: boolean
  onProgress?: (p: PackSyncProgress) => void
}): Promise<{ pack: PackwizPack; checked: number; downloaded: number; deleted: number }> {
  const instanceDir = getInstanceDir(options.gameDir)
  options.onProgress?.({ label: 'Читаем манифест сборки…', current: 0, total: 1 })

  const { pack, baseUrl } = await loadPack(options.packTomlUrl)
  const index = await loadIndex(baseUrl, pack)
  const expanded = await expandClientFiles(baseUrl, index.files)

  // desired entries for diff (post-expansion)
  const desired: PackwizIndexEntry[] = expanded.map((e) => e.entry)
  const localHashes = new Map<string, string>()

  for (const item of expanded) {
    const abs = join(instanceDir, item.destRel)
    if (!existsSync(abs)) continue
    if (shouldPreserve(item.entry, true) && !options.repair) {
      // treat as up-to-date without hashing for preserve files
      localHashes.set(item.destRel, item.entry.hash)
      continue
    }
    try {
      const h = await hashFile(abs, item.source.hashFormat)
      localHashes.set(item.destRel, h)
    } catch {
      /* missing/corrupt → redownload */
    }
  }

  const localExtraMods = listLocalModJars(instanceDir)
  const desiredJarSet = new Set(
    desired.filter((d) => d.file.startsWith('mods/') && d.file.endsWith('.jar')).map((d) => d.file),
  )
  const extras = localExtraMods.filter((m) => !desiredJarSet.has(m))

  const diff = diffPackFiles(desired, localHashes, {
    allowCustomMods: options.allowCustomMods,
    localExtraMods: extras,
  })

  const downloadPlan = expanded.filter((e) =>
    diff.toDownload.some((d) => d.file === e.destRel),
  )

  const total = downloadPlan.length
  let downloaded = 0

  for (const item of downloadPlan) {
    options.onProgress?.({
      label: 'Обновляем сборку…',
      current: downloaded,
      total: Math.max(total, 1),
      detail: item.destRel,
    })
    const abs = join(instanceDir, item.destRel)
    if (shouldPreserve(item.entry, existsSync(abs)) && !options.repair) {
      downloaded++
      continue
    }
    await downloadToFile(item.source.url, abs)
    const actual = await hashFile(abs, item.source.hashFormat)
    if (actual.toLowerCase() !== item.source.hash.toLowerCase()) {
      rmSync(abs, { force: true })
      throw new Error(`Хэш не совпал: ${item.destRel}`)
    }
    downloaded++
    options.onProgress?.({
      label: 'Обновляем сборку…',
      current: downloaded,
      total: Math.max(total, 1),
      detail: item.destRel,
    })
  }

  let deleted = 0
  for (const rel of diff.toDelete) {
    const abs = join(instanceDir, rel)
    if (existsSync(abs)) {
      rmSync(abs, { force: true })
      deleted++
    }
  }

  writeFileSync(
    getInstalledMetaPath(options.gameDir),
    JSON.stringify(
      {
        packVersion: pack.version,
        minecraft: pack.versions.minecraft,
        neoforge: pack.versions.neoforge,
        syncedAt: new Date().toISOString(),
        files: desired.length,
      },
      null,
      2,
    ),
    'utf8',
  )

  options.onProgress?.({
    label: 'Сборка актуальна',
    current: desired.length,
    total: desired.length,
  })

  return { pack, checked: desired.length, downloaded, deleted }
}

export function readInstalledMeta(gameDir?: string): {
  packVersion?: string
  minecraft?: string
  neoforge?: string
  files?: number
  syncedAt?: string
} | null {
  const path = getInstalledMetaPath(gameDir)
  if (!existsSync(path)) return null
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}
