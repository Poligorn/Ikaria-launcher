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
import {
  fetchTextWithRetry,
  fetchWithRetry,
  githubFriendlyConcurrency,
  mapPool,
} from '../../shared/http'
import type { PackwizIndexEntry, PackwizMetaFile, PackwizPack } from '../../shared/types'
import { getInstalledMetaPath, getInstanceDir } from './paths'

export interface PackSyncProgress {
  label: string
  current: number
  total: number
  detail?: string
  /** verify = hash check only; download = real transfers; done = sync finished */
  kind?: 'verify' | 'download' | 'done'
}

export interface PackSyncControls {
  signal?: AbortSignal
}

function baseUrlFromPackTomlUrl(packTomlUrl: string): string {
  return packTomlUrl.replace(/\/pack\.toml$/i, '/')
}

async function fetchText(url: string, signal?: AbortSignal): Promise<string> {
  return fetchTextWithRetry(url, { signal, retries: 5 })
}

async function hashFile(path: string, algo: string): Promise<string> {
  const hash = createHash(algo === 'sha1' ? 'sha1' : algo === 'sha512' ? 'sha512' : 'sha256')
  hash.update(readFileSync(path))
  return hash.digest('hex')
}

async function downloadToFile(url: string, dest: string, signal?: AbortSignal): Promise<void> {
  mkdirSync(dirname(dest), { recursive: true })
  const tmp = `${dest}.part`
  try {
    const res = await fetchWithRetry(url, {}, { signal, retries: 5 })
    if (!res.body) {
      throw new Error(`Скачивание не удалось: ${url} (пустой ответ)`)
    }
    const nodeStream = Readable.fromWeb(res.body as import('node:stream/web').ReadableStream)
    await pipeline(nodeStream, createWriteStream(tmp))
    renameSync(tmp, dest)
  } catch (err) {
    rmSync(tmp, { force: true })
    throw err
  }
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
    throw new Error(
      `Нет прямого URL для ${meta.filename} (CurseForge file ${cf['file-id']}, path ${a}/${b})`,
    )
  }
  throw new Error(`Нет URL загрузки для ${meta.filename}`)
}

export async function loadPack(
  packTomlUrl: string,
  signal?: AbortSignal,
): Promise<{ pack: PackwizPack; baseUrl: string }> {
  const raw = await fetchText(packTomlUrl, signal)
  const pack = parsePackToml(raw)
  return { pack, baseUrl: baseUrlFromPackTomlUrl(packTomlUrl) }
}

export async function loadIndex(baseUrl: string, pack: PackwizPack, signal?: AbortSignal) {
  const indexUrl = new URL(pack.index.file, baseUrl).toString()
  const raw = await fetchText(indexUrl, signal)
  return parseIndexToml(raw)
}

export async function expandClientFiles(
  baseUrl: string,
  entries: PackwizIndexEntry[],
  signal?: AbortSignal,
): Promise<
  Array<{
    entry: PackwizIndexEntry
    destRel: string
    source: { kind: 'pack' | 'remote'; url: string; hash: string; hashFormat: string }
  }>
> {
  const clientEntries = entries.filter((e) => isClientSyncPath(e.file))
  // Meta .pw.toml files also come from GitHub raw — keep concurrency low.
  const sampleUrl = new URL(clientEntries[0]?.file ?? 'pack.toml', baseUrl).toString()
  const concurrency = githubFriendlyConcurrency(sampleUrl, 4)

  const results = await mapPool(
    clientEntries,
    concurrency,
    async (entry) => {
      if (entry.metafile) {
        const metaUrl = new URL(entry.file, baseUrl).toString()
        const meta = parseMetaToml(await fetchText(metaUrl, signal))
        if (meta.side === 'server') return null
        const destRel = metafileTargetPath(entry.file, meta)
        return {
          entry: {
            ...entry,
            file: destRel,
            hash: meta.download.hash,
            hashFormat: meta.download.hashFormat,
          },
          destRel,
          source: {
            kind: 'remote' as const,
            url: resolveMetaDownloadUrl(meta),
            hash: meta.download.hash,
            hashFormat: meta.download.hashFormat,
          },
        }
      }
      return {
        entry,
        destRel: entry.file,
        source: {
          kind: 'pack' as const,
          url: new URL(entry.file, baseUrl).toString(),
          hash: entry.hash,
          hashFormat: entry.hashFormat ?? 'sha256',
        },
      }
    },
    signal,
  )

  return results.filter((x): x is NonNullable<typeof x> => x != null)
}

export async function syncPackwiz(options: {
  packTomlUrl: string
  gameDir?: string
  allowCustomMods?: boolean
  repair?: boolean
  onProgress?: (p: PackSyncProgress) => void
  signal?: AbortSignal
}): Promise<{
  pack: PackwizPack
  checked: number
  verified: number
  preserved: number
  downloaded: number
  deleted: number
}> {
  const instanceDir = getInstanceDir(options.gameDir)
  options.onProgress?.({
    kind: 'verify',
    label: 'Проверяем сборку…',
    current: 0,
    total: 1,
    detail: 'Читаем манифест',
  })

  const { pack, baseUrl } = await loadPack(options.packTomlUrl, options.signal)
  const index = await loadIndex(baseUrl, pack, options.signal)
  const expanded = await expandClientFiles(baseUrl, index.files, options.signal)

  const desired: PackwizIndexEntry[] = expanded.map((e) => e.entry)
  const localHashes = new Map<string, string>()
  const verifyTotal = Math.max(expanded.length, 1)
  let scanned = 0
  let preserved = 0

  // Hash jars/assets; treat preserve / config/* as already satisfied when present
  // (game rewrites configs after first launch — see PRESERVE_EXISTING_PREFIXES).
  for (const item of expanded) {
    if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
    const abs = join(instanceDir, item.destRel)
    scanned++
    if (scanned === 1 || scanned === verifyTotal || scanned % 25 === 0) {
      options.onProgress?.({
        kind: 'verify',
        label: 'Проверяем сборку…',
        current: scanned,
        total: verifyTotal,
        detail: item.destRel,
      })
    }
    if (!existsSync(abs)) continue
    if (shouldPreserve(item.entry, true) && !options.repair) {
      localHashes.set(item.destRel, item.entry.hash)
      preserved++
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

  const downloadPlan = expanded.filter((e) => diff.toDownload.some((d) => d.file === e.destRel))

  const total = downloadPlan.length
  let downloaded = 0
  let progressed = 0
  const concurrency = downloadPlan.length
    ? Math.min(
        ...downloadPlan.map((item) => githubFriendlyConcurrency(item.source.url, 6)),
        6,
      )
    : 1

  if (total > 0) {
    options.onProgress?.({
      kind: 'download',
      label: 'Обновляем сборку…',
      current: 0,
      total,
      detail: `Нужно скачать: ${total}`,
    })
  }

  await mapPool(
    downloadPlan,
    concurrency,
    async (item) => {
      if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      const abs = join(instanceDir, item.destRel)
      if (shouldPreserve(item.entry, existsSync(abs)) && !options.repair) {
        preserved++
        progressed++
        options.onProgress?.({
          kind: 'download',
          label: 'Обновляем сборку…',
          current: progressed,
          total: Math.max(total, 1),
          detail: item.destRel,
        })
        return
      }
      await downloadToFile(item.source.url, abs, options.signal)
      const actual = await hashFile(abs, item.source.hashFormat)
      if (actual.toLowerCase() !== item.source.hash.toLowerCase()) {
        rmSync(abs, { force: true })
        throw new Error(`Хэш не совпал: ${item.destRel}`)
      }
      downloaded++
      progressed++
      options.onProgress?.({
        kind: 'download',
        label: 'Обновляем сборку…',
        current: progressed,
        total: Math.max(total, 1),
        detail: item.destRel,
      })
    },
    options.signal,
  )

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
    kind: 'done',
    label: total > 0 ? 'Сборка обновлена' : 'Сборка актуальна',
    current: desired.length,
    total: desired.length,
  })

  return {
    pack,
    checked: desired.length,
    verified: diff.upToDate.length,
    preserved,
    downloaded,
    deleted,
  }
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
