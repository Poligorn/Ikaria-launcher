import { createHash } from 'node:crypto'
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import {
  computeManagedRemovals,
  diffPackFiles,
  isClientSyncPath,
  metafileTargetPath,
  nodeHashAlgorithm,
  parseIndexToml,
  parseMetaToml,
  parsePackToml,
  safeRelativePath,
  shouldPreserve,
} from '../../shared/packwiz'
import { indexMatchesPack } from '../../shared/pack-hash'
import { pipeToFileWithIdleTimeout } from '../../shared/download'
import {
  fetchTextWithRetry,
  fetchWithRetry,
  githubFriendlyConcurrency,
  isTransientError,
  mapPool,
} from '../../shared/http'
import { DOWNLOAD_MIRROR_ORIGIN, mirrorUrlForPackFile } from '../../shared/download-mirror'
import { launcherLog } from './launcher-log'
import { removeDisabledTwin, resolveLocalPackFile } from './low-end-mode'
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
  try {
    return await fetchTextWithRetry(url, { signal, retries: 5 })
  } catch (err) {
    if (signal?.aborted) throw err
    const mirror = mirrorUrlForPackFile(url)
    if (!mirror) throw err
    launcherLog.warn('Pack file fetch failed, trying mirror', {
      url,
      mirror,
      error: err instanceof Error ? err.message : String(err),
    })
    return fetchTextWithRetry(mirror, { signal, retries: 3 })
  }
}

/** Stream-hash a file (does not block the main process like readFileSync did). */
async function hashFile(path: string, format: string): Promise<string | null> {
  const algo = nodeHashAlgorithm(format)
  if (!algo) return null // e.g. murmur2: cannot verify locally
  const hash = createHash(algo)
  for await (const chunk of createReadStream(path)) hash.update(chunk as Buffer)
  return hash.digest('hex')
}

/** Body must make progress at least every 30 s, otherwise the attempt is retried. */
const DOWNLOAD_IDLE_TIMEOUT_MS = 30_000
const DOWNLOAD_ATTEMPTS = 3

async function downloadOnce(url: string, tmp: string, dest: string, signal?: AbortSignal): Promise<void> {
  let lastError: unknown
  for (let attempt = 1; attempt <= DOWNLOAD_ATTEMPTS; attempt++) {
    try {
      const res = await fetchWithRetry(url, {}, { signal, retries: 5 })
      if (!res.body) {
        throw new Error(`Скачивание не удалось: ${url} (пустой ответ)`)
      }
      const nodeStream = Readable.fromWeb(res.body as import('node:stream/web').ReadableStream)
      await pipeToFileWithIdleTimeout(nodeStream, tmp, DOWNLOAD_IDLE_TIMEOUT_MS, signal)
      renameSync(tmp, dest)
      return
    } catch (err) {
      rmSync(tmp, { force: true })
      lastError = err
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      if (!isTransientError(err) || attempt === DOWNLOAD_ATTEMPTS) throw err
      launcherLog.warn('Download interrupted, retrying', {
        url,
        attempt,
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

async function downloadToFile(
  url: string,
  dest: string,
  signal?: AbortSignal,
  fallbackUrls: string[] = [],
): Promise<void> {
  mkdirSync(dirname(dest), { recursive: true })
  const tmp = `${dest}.part`
  const candidates = [url, ...fallbackUrls.filter((item) => item && item !== url)]
  let lastError: unknown
  for (const candidate of candidates) {
    try {
      await downloadOnce(candidate, tmp, dest, signal)
      return
    } catch (err) {
      lastError = err
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      if (candidate !== candidates[candidates.length - 1]) {
        launcherLog.warn('Download failed, trying mirror', {
          url: candidate,
          error: err instanceof Error ? err.message : String(err),
        })
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

/** Запасные адреса: тот же файл сборки или jar из уже переписанного .pw.toml на зеркале. */
async function mirrorFallbacksFor(
  item: ExpandedPackFile,
  packTomlUrl: string,
  signal?: AbortSignal,
): Promise<string[]> {
  const fallbacks: string[] = []
  const mapped = mirrorUrlForPackFile(item.source.url)
  if (mapped) fallbacks.push(mapped)
  if (!item.metaFile || item.source.url.startsWith(`${DOWNLOAD_MIRROR_ORIGIN}/`)) return fallbacks
  const metaMirror = mirrorUrlForPackFile(new URL(item.metaFile, packBaseForMirror(packTomlUrl)).toString())
  if (!metaMirror) return fallbacks
  try {
    const meta = parseMetaToml(await fetchTextWithRetry(metaMirror, { signal, retries: 3 }))
    const mirrored = resolveMetaDownloadUrl(meta)
    if (mirrored && mirrored !== item.source.url && !fallbacks.includes(mirrored)) fallbacks.push(mirrored)
  } catch (err) {
    if (signal?.aborted) throw err
    launcherLog.warn('Mirror mod metadata unavailable', {
      metaMirror,
      error: err instanceof Error ? err.message : String(err),
    })
  }
  return fallbacks
}

function packBaseForMirror(packTomlUrl: string): string {
  return baseUrlFromPackTomlUrl(packTomlUrl)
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
  try {
    const raw = await fetchTextWithRetry(packTomlUrl, { signal, retries: 5 })
    return { pack: parsePackToml(raw), baseUrl: baseUrlFromPackTomlUrl(packTomlUrl) }
  } catch (err) {
    if (signal?.aborted) throw err
    const mirror = mirrorUrlForPackFile(packTomlUrl)
    if (!mirror) throw err
    launcherLog.warn('pack.toml fetch failed, trying mirror', {
      url: packTomlUrl,
      mirror,
      error: err instanceof Error ? err.message : String(err),
    })
    const raw = await fetchTextWithRetry(mirror, { signal, retries: 3 })
    return { pack: parsePackToml(raw), baseUrl: baseUrlFromPackTomlUrl(mirror) }
  }
}

/**
 * Fetch index.toml and verify it against `pack.toml`'s `[index].hash`.
 * raw.githubusercontent.com caches for ~5 min, so right after a push pack.toml and
 * index.toml can come from different commits; on mismatch retry once with a cache-buster.
 */
export async function loadIndexChecked(baseUrl: string, pack: PackwizPack, signal?: AbortSignal) {
  const indexUrl = new URL(pack.index.file, baseUrl).toString()
  let raw = await fetchText(indexUrl, signal)
  let matches = indexMatchesPack(raw, pack)
  if (matches === false) {
    const busted = `${indexUrl}${indexUrl.includes('?') ? '&' : '?'}cb=${Date.now()}`
    raw = await fetchText(busted, signal)
    matches = indexMatchesPack(raw, pack)
    if (matches === false) {
      launcherLog.warn('index.toml hash does not match pack.toml (stale CDN?)', {
        indexUrl,
        expected: pack.index.hash,
      })
    }
  }
  return { index: parseIndexToml(raw), hashMatches: matches }
}

export async function loadIndex(baseUrl: string, pack: PackwizPack, signal?: AbortSignal) {
  return (await loadIndexChecked(baseUrl, pack, signal)).index
}

export interface ExpandedPackFile {
  entry: PackwizIndexEntry
  destRel: string
  /** Исходный путь .pw.toml в индексе. Нужен, чтобы взять URL jar с зеркала. */
  metaFile?: string
  /** `side` from the .pw.toml (metafiles only); drives «Режим для слабых ПК». */
  side?: 'client' | 'server' | 'both'
  source: { kind: 'pack' | 'remote'; url: string; hash: string; hashFormat: string }
}

/**
 * Resolved file list cached on disk. The index hash covers every metafile hash, so while
 * `pack.toml`'s `[index].hash` is unchanged the list is still valid and we can skip
 * downloading index.toml plus one .pw.toml per mod (~150 requests) on every launch.
 */
interface PackCache {
  version: 3
  packTomlUrl: string
  indexHash: string
  files: ExpandedPackFile[]
}

function getPackCachePath(gameDir?: string): string {
  return join(getInstanceDir(gameDir), 'pack-cache.json')
}

function readPackCache(gameDir: string | undefined, packTomlUrl: string, indexHash: string) {
  try {
    const path = getPackCachePath(gameDir)
    if (!existsSync(path)) return null
    const cache = JSON.parse(readFileSync(path, 'utf8')) as PackCache
    if (cache.version !== 3 || cache.packTomlUrl !== packTomlUrl || cache.indexHash !== indexHash) {
      return null
    }
    // Re-validate paths in case the cache file was edited / corrupted.
    if (!cache.files.every((f) => safeRelativePath(f.destRel))) return null
    return cache.files
  } catch {
    return null
  }
}

function writePackCache(
  gameDir: string | undefined,
  packTomlUrl: string,
  indexHash: string,
  files: ExpandedPackFile[],
): void {
  const cache: PackCache = { version: 3, packTomlUrl, indexHash, files }
  const path = getPackCachePath(gameDir)
  writeFileSync(`${path}.tmp`, JSON.stringify(cache), 'utf8')
  renameSync(`${path}.tmp`, path)
}

export async function expandClientFiles(
  baseUrl: string,
  entries: PackwizIndexEntry[],
  signal?: AbortSignal,
): Promise<ExpandedPackFile[]> {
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
        const destRel = safeRelativePath(metafileTargetPath(entry.file, meta))
        if (!destRel) throw new Error(`Небезопасный путь в сборке: ${entry.file}`)
        return {
          side: meta.side,
          metaFile: entry.file,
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
      const plainRel = safeRelativePath(entry.file)
      if (!plainRel) throw new Error(`Небезопасный путь в сборке: ${entry.file}`)
      return {
        entry,
        destRel: plainRel,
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
  /** «Режим для слабых ПК»: client mods renamed to .jar.disabled count as installed. */
  lowEndMode?: boolean
  onProgress?: (p: PackSyncProgress) => void
  signal?: AbortSignal
}): Promise<{
  pack: PackwizPack
  /** Pack-relative paths of mods the pack marks `side = "client"` (mods/x.jar). */
  clientMods: string[]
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
  let expanded = options.repair
    ? null
    : readPackCache(options.gameDir, options.packTomlUrl, pack.index.hash)
  if (expanded) {
    launcherLog.info('Pack file list reused from cache', { indexHash: pack.index.hash })
  } else {
    const { index, hashMatches } = await loadIndexChecked(baseUrl, pack, options.signal)
    expanded = await expandClientFiles(baseUrl, index.files, options.signal)
    try {
      // Never cache a list built from a mismatching (stale) index under pack.toml's hash.
      if (hashMatches === true) {
        writePackCache(options.gameDir, options.packTomlUrl, pack.index.hash, expanded)
      }
    } catch (err) {
      launcherLog.warn('Could not write pack cache', {
        error: err instanceof Error ? err.message : String(err),
      })
    }
  }

  const desired: PackwizIndexEntry[] = expanded.map((e) => e.entry)
  const localHashes = new Map<string, string>()
  const verifyTotal = Math.max(expanded.length, 1)
  let scanned = 0
  let preserved = 0

  // Hash jars/assets; treat preserve / config/* as already satisfied when present
  // (game rewrites configs after first launch — see PRESERVE_EXISTING_PREFIXES).
  for (const item of expanded) {
    if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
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
    // In low-end mode a renamed `.jar.disabled` is the installed copy (verified by hash too).
    const localPath = resolveLocalPackFile(instanceDir, item.destRel, options.lowEndMode === true)
    if (!localPath) continue
    if (shouldPreserve(item.entry, true) && !options.repair) {
      localHashes.set(item.destRel, item.entry.hash)
      preserved++
      continue
    }
    try {
      const h = await hashFile(localPath, item.source.hashFormat)
      // Unsupported hash format (e.g. murmur2): cannot verify, an existing file counts as valid.
      localHashes.set(item.destRel, h ?? item.entry.hash)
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
      try {
        await downloadToFile(item.source.url, abs, options.signal)
      } catch (err) {
        if (options.signal?.aborted) throw err
        const fallbacks = await mirrorFallbacksFor(item, options.packTomlUrl, options.signal)
        if (!fallbacks.length) throw err
        await downloadToFile(fallbacks[0]!, abs, options.signal, fallbacks.slice(1))
      }
      const actual = await hashFile(abs, item.source.hashFormat)
      if (actual != null && actual.toLowerCase() !== item.source.hash.toLowerCase()) {
        rmSync(abs, { force: true })
        throw new Error(`Хэш не совпал: ${item.destRel}`)
      }
      removeDisabledTwin(instanceDir, item.destRel) // fresh jar replaces a stale .disabled copy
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

  // Files the previous sync installed that the new pack dropped (jars, configs, kubejs…),
  // plus unknown extra jars in mods/ unless custom mods are allowed.
  const previousManaged = readInstalledManaged(options.gameDir)
  const removals = new Set([
    ...diff.toDelete,
    ...computeManagedRemovals(
      previousManaged,
      desired.map((d) => d.file),
    ),
  ])
  let deleted = 0
  for (const rel of removals) {
    if (!safeRelativePath(rel)) continue
    const abs = join(instanceDir, rel)
    if (existsSync(abs)) {
      rmSync(abs, { force: true })
      deleted++
      launcherLog.info('Removed file no longer in pack', { file: rel })
    }
    removeDisabledTwin(instanceDir, rel)
  }
  const clientMods = expanded
    .filter((e) => e.side === 'client' && e.destRel.startsWith('mods/') && e.destRel.endsWith('.jar'))
    .map((e) => e.destRel)

  writeFileSync(
    getInstalledMetaPath(options.gameDir),
    JSON.stringify(
      {
        packVersion: pack.version,
        minecraft: pack.versions.minecraft,
        neoforge: pack.versions.neoforge,
        syncedAt: new Date().toISOString(),
        files: desired.length,
        managedFiles: desired.map((d) => d.file),
        clientMods,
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
    clientMods,
    checked: desired.length,
    verified: diff.upToDate.length,
    preserved,
    downloaded,
    deleted,
  }
}

function readInstalledManaged(gameDir?: string): string[] | undefined {
  const path = getInstalledMetaPath(gameDir)
  if (!existsSync(path)) return undefined
  try {
    const data = JSON.parse(readFileSync(path, 'utf8')) as { managedFiles?: unknown }
    return Array.isArray(data.managedFiles)
      ? data.managedFiles.filter((f): f is string => typeof f === 'string')
      : undefined
  } catch {
    return undefined
  }
}

export function readInstalledMeta(gameDir?: string): {
  packVersion?: string
  minecraft?: string
  neoforge?: string
  files?: number
  syncedAt?: string
  clientMods?: string[]
} | null {
  const path = getInstalledMetaPath(gameDir)
  if (!existsSync(path)) return null
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    return null
  }
}
