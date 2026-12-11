import { parse as parseToml } from 'smol-toml'
import type {
  PackwizIndex,
  PackwizIndexEntry,
  PackwizMetaFile,
  PackwizPack,
} from './types'

/** Paths that must never be overwritten after first install even without preserve flag. */
export const ALWAYS_PRESERVE = new Set([
  'options.txt',
  'servers.dat',
])

/**
 * Prefixes that are kept once present on disk (unless repair=true).
 *
 * Minecraft / NeoForge / mods rewrite many pack `config/*` files on first launch.
 * Packwiz marks those with `preserve = true`, but MC-Ikaria currently ships none.
 * Without this, every relaunch treats ~all configs as dirty and re-downloads them
 * (looks like a full modpack re-download even when jars are unchanged).
 */
export const PRESERVE_EXISTING_PREFIXES = ['config/', 'defaultconfigs/'] as const

/** Directories / prefixes synced from the pack index for the client instance. */
export const CLIENT_SYNC_PREFIXES = [
  'mods/',
  'config/',
  'kubejs/',
  'resourcepacks/',
  'shaderpacks/',
  'defaultconfigs/',
]

/** Top-level pack files that belong in the instance root. */
export const CLIENT_ROOT_FILES = new Set([
  'options.txt',
  'servers.dat',
  'pack.toml',
])

export function parsePackToml(raw: string): PackwizPack {
  const data = parseToml(raw) as Record<string, unknown>
  const index = data.index as Record<string, unknown>
  const versions = (data.versions ?? {}) as Record<string, string>
  if (!index?.file || !index?.hash) {
    throw new Error('pack.toml: missing [index]')
  }
  if (!versions.minecraft) {
    throw new Error('pack.toml: missing versions.minecraft')
  }
  return {
    name: String(data.name ?? 'Unknown'),
    author: data.author ? String(data.author) : undefined,
    version: String(data.version ?? '0.0.0'),
    packFormat: String(data['pack-format'] ?? ''),
    index: {
      file: String(index.file),
      hashFormat: String(index['hash-format'] ?? 'sha256'),
      hash: String(index.hash),
    },
    versions: {
      minecraft: versions.minecraft,
      neoforge: versions.neoforge,
      forge: versions.forge,
      fabric: versions.fabric,
    },
  }
}

export function parseIndexToml(raw: string): PackwizIndex {
  const data = parseToml(raw) as Record<string, unknown>
  const filesRaw = (data.files as Array<Record<string, unknown>>) ?? []
  const files: PackwizIndexEntry[] = filesRaw.map((f) => ({
    file: String(f.file),
    hash: String(f.hash),
    hashFormat: f['hash-format'] ? String(f['hash-format']) : undefined,
    alias: f.alias ? String(f.alias) : undefined,
    metafile: Boolean(f.metafile),
    preserve: Boolean(f.preserve),
  }))
  return {
    hashFormat: String(data['hash-format'] ?? 'sha256'),
    files,
  }
}

export function parseMetaToml(raw: string): PackwizMetaFile {
  const data = parseToml(raw) as Record<string, unknown>
  const download = data.download as Record<string, unknown>
  if (!download?.hash) {
    throw new Error('meta .pw.toml: missing [download].hash')
  }
  return {
    name: String(data.name ?? ''),
    filename: String(data.filename ?? ''),
    side: (data.side as PackwizMetaFile['side']) ?? 'both',
    download: {
      url: download.url ? String(download.url) : undefined,
      hashFormat: String(download['hash-format'] ?? 'sha256'),
      hash: String(download.hash),
      mode: download.mode ? String(download.mode) : undefined,
    },
    update: data.update as Record<string, unknown> | undefined,
  }
}

export function isClientSideEntry(entry: PackwizIndexEntry, meta?: PackwizMetaFile): boolean {
  if (meta?.side === 'server') return false
  return isClientSyncPath(entry.file)
}

export function isClientSyncPath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, '/')
  if (CLIENT_ROOT_FILES.has(normalized)) return true
  return CLIENT_SYNC_PREFIXES.some((p) => normalized.startsWith(p))
}

export function shouldPreserve(
  entry: PackwizIndexEntry,
  localExists: boolean,
): boolean {
  if (!localExists) return false
  const normalized = entry.file.replace(/\\/g, '/')
  if (ALWAYS_PRESERVE.has(normalized)) return true
  if (entry.preserve) return true
  if (PRESERVE_EXISTING_PREFIXES.some((p) => normalized.startsWith(p))) return true
  return false
}

export interface HashDiffResult {
  toDownload: PackwizIndexEntry[]
  upToDate: PackwizIndexEntry[]
  toDelete: string[]
}

/**
 * Compare desired client files against local hash map.
 * `localHashes` maps relative path → lowercase hex hash (same format as index).
 * `localExtraMods` are jar files under mods/ not present in the desired set.
 */
export function diffPackFiles(
  desired: PackwizIndexEntry[],
  localHashes: Map<string, string>,
  options: { allowCustomMods?: boolean; localExtraMods?: string[] } = {},
): HashDiffResult {
  const toDownload: PackwizIndexEntry[] = []
  const upToDate: PackwizIndexEntry[] = []
  const desiredPaths = new Set<string>()

  for (const entry of desired) {
    const key = entry.file.replace(/\\/g, '/')
    desiredPaths.add(key)
    const local = localHashes.get(key)
    if (local && local.toLowerCase() === entry.hash.toLowerCase()) {
      upToDate.push(entry)
    } else if (shouldPreserve(entry, Boolean(local || localHashes.has(key)))) {
      // Preserve existing user file even if hash differs / missing from desired hash match
      if (local) {
        upToDate.push(entry)
      } else {
        toDownload.push(entry)
      }
    } else {
      toDownload.push(entry)
    }
  }

  const toDelete: string[] = []
  if (!options.allowCustomMods) {
    for (const extra of options.localExtraMods ?? []) {
      const key = extra.replace(/\\/g, '/')
      if (!desiredPaths.has(key) && key.startsWith('mods/') && key.endsWith('.jar')) {
        toDelete.push(key)
      }
    }
  }

  return { toDownload, upToDate, toDelete }
}

/** Resolve the on-disk path for a metafile entry (the jar), not the .pw.toml. */
export function metafileTargetPath(metaPath: string, meta: PackwizMetaFile): string {
  const dir = metaPath.replace(/\\/g, '/').split('/').slice(0, -1).join('/')
  return dir ? `${dir}/${meta.filename}` : meta.filename
}

export function curseforgeFallbackUrl(fileId: number): string | undefined {
  if (!fileId || fileId <= 0) return undefined
  const id = String(fileId)
  const a = id.slice(0, id.length - 3) || '0'
  const b = id.slice(-3).replace(/^0+/, '') || '0'
  return `https://mediafilez.forgecdn.net/files/${a}/${b}/`
}

/**
 * Normalise a pack-relative path and reject anything that could escape the instance
 * directory (`..`, absolute paths, drive letters, NUL). Index/meta files come from a
 * remote repo, so `filename = "../../x"` must never be written outside `instances/ikaria`.
 */
export function safeRelativePath(rel: string): string | null {
  if (!rel || rel.includes('\0')) return null
  const normalized = rel.replace(/\\/g, '/')
  if (normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized)) return null
  const parts = normalized.split('/')
  if (parts.some((p) => p === '..' || p === '' || p === '.')) return null
  return parts.join('/')
}

export type NodeHashAlgorithm = 'sha1' | 'sha256' | 'sha512' | 'md5'

/** Hash formats we can verify locally. `murmur2` (CurseForge) etc. return null. */
export function nodeHashAlgorithm(format: string | undefined): NodeHashAlgorithm | null {
  const f = (format ?? 'sha256').toLowerCase()
  return f === 'sha1' || f === 'sha256' || f === 'sha512' || f === 'md5' ? f : null
}

/**
 * Files the launcher installed on the previous sync that the new pack no longer contains
 * (mods removed/renamed, deleted configs/kubejs scripts). Only files we managed are removed,
 * so user-added files are untouched; `options.txt` / `servers.dat` are never removed.
 */
export function computeManagedRemovals(
  previousManaged: string[] | undefined,
  desiredPaths: Iterable<string>,
): string[] {
  if (!previousManaged?.length) return []
  const desired = new Set([...desiredPaths].map((p) => p.replace(/\\/g, '/')))
  const out: string[] = []
  for (const raw of previousManaged) {
    const safe = safeRelativePath(raw)
    if (!safe || desired.has(safe)) continue
    if (ALWAYS_PRESERVE.has(safe) || !isClientSyncPath(safe) || CLIENT_ROOT_FILES.has(safe)) continue
    out.push(safe)
  }
  return out
}

export interface PackUpdateInfo {
  installed?: string
  latest: string
  /** True when the remote pack version differs from the installed one (or nothing installed). */
  available: boolean
}

/** Any version difference counts (the dev channel may move backwards). */
export function comparePackVersions(installed: string | undefined, latest: string): PackUpdateInfo {
  return { installed, latest, available: !installed || installed !== latest }
}
