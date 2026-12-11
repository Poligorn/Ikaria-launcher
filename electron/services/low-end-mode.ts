import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
  copyFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import {
  SODIUM_BACKUP_PATH,
  SODIUM_OPTIONS_PATH,
  buildLowEndSodiumOptions,
  parseModsToml,
  planLowEndMods,
  type LowEndPlan,
  type ModInfo,
} from '../../shared/low-end'
import { fileSource, readZipEntry } from '../../shared/zip-read'

/**
 * «Режим для слабых ПК»: renames client-only mods to `.jar.disabled` and writes the minimal
 * Sodium preset, both reversibly. Deliberately has no Electron imports (unit-testable);
 * the orchestrator passes the instance directory.
 */

const STATE_FILE = 'lowend-state.json'
const DISABLED_SUFFIX = '.disabled'

interface LowEndState {
  version: 1
  /** File names (e.g. `iris-….jar`) renamed to `.jar.disabled` by this mode. */
  disabled: string[]
  /** How config/sodium-options.json was handled: 'backup' = original saved, 'created' = none existed. */
  sodium?: 'backup' | 'created'
}

export interface LowEndResult {
  enabled: boolean
  disabled: string[]
  restored: string[]
  kept: LowEndPlan['keep']
  /** true when the client mod list is unknown yet (no Packwiz sync since this feature shipped). */
  modsSkipped: boolean
  sodium: 'applied' | 'restored' | 'removed' | 'unchanged'
  errors: string[]
}

function statePath(instanceDir: string): string {
  return join(instanceDir, STATE_FILE)
}

function readState(instanceDir: string): LowEndState {
  try {
    const raw = JSON.parse(readFileSync(statePath(instanceDir), 'utf8')) as Partial<LowEndState>
    return {
      version: 1,
      disabled: Array.isArray(raw.disabled) ? raw.disabled.filter((x) => typeof x === 'string') : [],
      sodium: raw.sodium === 'backup' || raw.sodium === 'created' ? raw.sodium : undefined,
    }
  } catch {
    return { version: 1, disabled: [] }
  }
}

function writeState(instanceDir: string, state: LowEndState): void {
  writeFileSync(statePath(instanceDir), JSON.stringify(state, null, 2), 'utf8')
}

function modsDir(instanceDir: string): string {
  return join(instanceDir, 'mods')
}

/** `iris-1.jar` for both `iris-1.jar` and `iris-1.jar.disabled`; null for other files. */
function modFileName(entry: string): string | null {
  if (entry.endsWith('.jar')) return entry
  if (entry.endsWith(`.jar${DISABLED_SUFFIX}`)) return entry.slice(0, -DISABLED_SUFFIX.length)
  return null
}

async function readModInfo(path: string, file: string): Promise<ModInfo> {
  let src: Awaited<ReturnType<typeof fileSource>> | null = null
  try {
    src = await fileSource(path)
    for (const name of ['META-INF/neoforge.mods.toml', 'META-INF/mods.toml']) {
      const buf = await readZipEntry(src, name)
      if (buf) {
        const { ids, required } = parseModsToml(buf.toString('utf8'))
        return { file, ids, required }
      }
    }
  } catch {
    /* unreadable jar → treated as having no metadata */
  } finally {
    await src?.close().catch(() => undefined)
  }
  return { file, ids: [], required: [] }
}

async function listInstalledMods(instanceDir: string): Promise<ModInfo[]> {
  const dir = modsDir(instanceDir)
  if (!existsSync(dir)) return []
  const seen = new Set<string>()
  const out: ModInfo[] = []
  for (const entry of readdirSync(dir)) {
    const file = modFileName(entry)
    if (!file || seen.has(file)) continue
    seen.add(file)
    // Prefer the enabled jar if both exist.
    const real = existsSync(join(dir, file)) ? join(dir, file) : join(dir, `${file}${DISABLED_SUFFIX}`)
    out.push(await readModInfo(real, file))
  }
  return out
}

function disableJar(instanceDir: string, file: string): void {
  const jar = join(modsDir(instanceDir), file)
  const off = `${jar}${DISABLED_SUFFIX}`
  if (!existsSync(jar)) return
  rmSync(off, { force: true })
  renameSync(jar, off)
}

/** Returns true if the mod is enabled afterwards. */
function enableJar(instanceDir: string, file: string): boolean {
  const jar = join(modsDir(instanceDir), file)
  const off = `${jar}${DISABLED_SUFFIX}`
  if (existsSync(off)) {
    if (existsSync(jar)) rmSync(off, { force: true }) // a fresh jar was downloaded: drop the stale one
    else renameSync(off, jar)
  }
  return existsSync(jar)
}

function writeAtomic(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(`${path}.tmp`, text, 'utf8')
  renameSync(`${path}.tmp`, path)
}

function applySodium(instanceDir: string, state: LowEndState): 'applied' {
  const options = join(instanceDir, SODIUM_OPTIONS_PATH)
  const backup = join(instanceDir, SODIUM_BACKUP_PATH)
  if (!state.sodium) {
    if (existsSync(options)) {
      if (!existsSync(backup)) copyFileSync(options, backup) // never overwrite an existing backup
      state.sodium = 'backup'
    } else if (existsSync(backup)) {
      state.sodium = 'backup'
    } else {
      state.sodium = 'created'
    }
  }
  const existing = existsSync(options) ? readFileSync(options, 'utf8') : null
  writeAtomic(options, buildLowEndSodiumOptions(existing))
  return 'applied'
}

function restoreSodium(instanceDir: string, state: LowEndState): 'restored' | 'removed' | 'unchanged' {
  const options = join(instanceDir, SODIUM_OPTIONS_PATH)
  const backup = join(instanceDir, SODIUM_BACKUP_PATH)
  if (existsSync(backup)) {
    writeAtomic(options, readFileSync(backup, 'utf8'))
    rmSync(backup, { force: true })
    return 'restored'
  }
  if (state.sodium === 'created' && existsSync(options)) {
    rmSync(options, { force: true })
    return 'removed'
  }
  return 'unchanged'
}

export interface ApplyLowEndOptions {
  instanceDir: string
  enabled: boolean
  /** Pack-relative paths (`mods/x.jar`) of mods marked `side = "client"`; undefined = unknown. */
  clientMods?: string[]
}

/**
 * Idempotent: call on toggle and before every launch (after the Packwiz sync).
 * enabled  → disable client mods except the protected/required ones, write minimal Sodium options
 * disabled → restore every mod and the original Sodium options
 */
export async function applyLowEndMode(options: ApplyLowEndOptions): Promise<LowEndResult> {
  const { instanceDir, enabled } = options
  const state = readState(instanceDir)
  const result: LowEndResult = {
    enabled,
    disabled: [],
    restored: [],
    kept: [],
    modsSkipped: false,
    sodium: 'unchanged',
    errors: [],
  }
  const attempt = (label: string, fn: () => void) => {
    try {
      fn()
    } catch (err) {
      result.errors.push(`${label}: ${err instanceof Error ? err.message : String(err)}`)
    }
  }

  const clientFiles = options.clientMods
    ?.map((rel) => rel.replace(/\\/g, '/'))
    .filter((rel) => rel.startsWith('mods/') && rel.endsWith('.jar'))
    .map((rel) => rel.slice('mods/'.length))

  if (!enabled) {
    const toRestore = new Set(state.disabled)
    for (const f of clientFiles ?? []) toRestore.add(f)
    for (const file of toRestore) {
      attempt(`restore ${file}`, () => {
        const off = join(modsDir(instanceDir), `${file}${DISABLED_SUFFIX}`)
        const had = existsSync(off)
        if (enableJar(instanceDir, file) && had) result.restored.push(file)
      })
    }
    attempt('sodium', () => {
      result.sodium = restoreSodium(instanceDir, state)
    })
    if (result.errors.length === 0) rmSync(statePath(instanceDir), { force: true })
    return result
  }

  // enabled
  if (clientFiles) {
    const mods = await listInstalledMods(instanceDir)
    const plan = planLowEndMods(mods, clientFiles)
    result.kept = plan.keep
    const disabledNow = new Set(state.disabled)
    for (const file of plan.disable) {
      attempt(`disable ${file}`, () => {
        disableJar(instanceDir, file)
        if (existsSync(join(modsDir(instanceDir), `${file}${DISABLED_SUFFIX}`))) {
          disabledNow.add(file)
          result.disabled.push(file)
        }
      })
    }
    // Mods disabled earlier that are now protected (pack changed) must come back.
    for (const keep of plan.keep) {
      if (disabledNow.has(keep.file)) {
        attempt(`restore ${keep.file}`, () => {
          if (enableJar(instanceDir, keep.file)) {
            disabledNow.delete(keep.file)
            result.restored.push(keep.file)
          }
        })
      }
    }
    // Drop entries whose mod was removed from the pack.
    state.disabled = [...disabledNow].filter(
      (f) => existsSync(join(modsDir(instanceDir), `${f}${DISABLED_SUFFIX}`)),
    )
  } else {
    result.modsSkipped = true
  }

  attempt('sodium', () => {
    result.sodium = applySodium(instanceDir, state)
  })
  writeState(instanceDir, state)
  return result
}

/* ---------- helpers for the Packwiz sync ---------- */

/**
 * Where to hash the local copy of a pack file. In low-end mode a client mod that we renamed
 * to `.jar.disabled` still counts as installed, so sync neither re-downloads it nor deletes it.
 */
export function resolveLocalPackFile(
  instanceDir: string,
  destRel: string,
  lowEndMode: boolean,
): string | null {
  const abs = join(instanceDir, destRel)
  if (existsSync(abs)) return abs
  const off = `${abs}${DISABLED_SUFFIX}`
  if (lowEndMode && destRel.endsWith('.jar') && existsSync(off)) return off
  return null
}

/** Remove the `.disabled` twin of a pack file (after a fresh download or when the mod left the pack). */
export function removeDisabledTwin(instanceDir: string, destRel: string): void {
  if (destRel.endsWith('.jar')) rmSync(join(instanceDir, `${destRel}${DISABLED_SUFFIX}`), { force: true })
}
