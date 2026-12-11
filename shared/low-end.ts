import { parse as parseToml } from 'smol-toml'

/**
 * Pure logic of «Режим для слабых ПК»: which client mods may be disabled and the
 * minimal Sodium preset. No I/O here; see electron/services/low-end-mode.ts.
 */

/** Mod ids that must always stay enabled in low-end mode. */
export const LOW_END_PROTECTED_MOD_IDS: readonly string[] = ['sodium']

/**
 * File-name prefixes that must always stay enabled.
 * - sodium: the renderer whose minimal settings this mode applies.
 * - CustomSkinLoader: not decorative, it is what shows Ely.by/Mojang skins on the
 *   NeoLogin (online-mode=false) server (TZ 4.1); it has no mods.toml so it is matched by name.
 */
export const LOW_END_PROTECTED_FILE_PREFIXES: readonly string[] = ['sodium-', 'customskinloader']

export interface ModInfo {
  /** File name in mods/, e.g. `sodium-neoforge-0.8.12+mc1.21.1.jar`. */
  file: string
  /** modIds declared by the jar (may be empty when no mods.toml was found). */
  ids: string[]
  /** modIds this jar requires (type = required / mandatory = true). */
  required: string[]
}

export interface ParsedModsToml {
  ids: string[]
  required: string[]
}

/** Parse META-INF/neoforge.mods.toml (tolerates templated/invalid TOML with a regex fallback). */
export function parseModsToml(text: string): ParsedModsToml {
  try {
    const data = parseToml(text) as {
      mods?: Array<{ modId?: string }>
      dependencies?: Record<string, Array<Record<string, unknown>>>
    }
    const ids = (data.mods ?? []).map((m) => m.modId).filter((x): x is string => !!x)
    const required: string[] = []
    for (const list of Object.values(data.dependencies ?? {})) {
      for (const dep of Array.isArray(list) ? list : []) {
        if (isRequiredDep(dep.type as string | undefined, dep.mandatory as boolean | undefined, dep.side as string | undefined) && typeof dep.modId === 'string') {
          required.push(dep.modId)
        }
      }
    }
    return { ids, required }
  } catch {
    return parseModsTomlLoose(text)
  }
}

function isRequiredDep(type?: string, mandatory?: boolean, side?: string): boolean {
  if (side && side.toUpperCase() === 'SERVER') return false
  if (type) return type.toLowerCase() === 'required'
  return mandatory !== false
}

function parseModsTomlLoose(text: string): ParsedModsToml {
  const [head, ...depBlocks] = text.split(/\[\[dependencies\.[^\]]+\]\]/)
  const ids = [...head.matchAll(/modId\s*=\s*"([^"]+)"/g)].map((m) => m[1])
  const required: string[] = []
  for (const block of depBlocks) {
    const id = /modId\s*=\s*"([^"]+)"/.exec(block)?.[1]
    if (!id) continue
    const type = /type\s*=\s*"([^"]+)"/.exec(block)?.[1]
    const mandatory = /mandatory\s*=\s*(true|false)/.exec(block)?.[1]
    const side = /side\s*=\s*"([^"]+)"/.exec(block)?.[1]
    if (isRequiredDep(type, mandatory ? mandatory === 'true' : undefined, side)) required.push(id)
  }
  return { ids, required }
}

export function isProtectedByName(file: string): boolean {
  const lower = file.toLowerCase()
  return LOW_END_PROTECTED_FILE_PREFIXES.some((p) => lower.startsWith(p))
}

export type KeepReason = 'sodium' | 'protected-name' | 'required-by-other-mod'

export interface LowEndPlan {
  /** Client mods to rename to .jar.disabled. */
  disable: string[]
  /** Client mods that stay enabled, with the reason. */
  keep: Array<{ file: string; reason: KeepReason; requiredBy?: string }>
}

/**
 * Decide which client mods can be disabled without breaking the game.
 *
 * @param mods        every installed mod (enabled or disabled), with ids and required deps
 * @param clientFiles file names of mods the pack marks `side = "client"`
 *
 * A client mod is kept when it is Sodium / protected by name, or when any kept mod
 * (including non-client mods) requires one of its ids — resolved transitively, so a pair like
 * sway <-> mc2_interactivefoliage is kept or disabled together.
 */
export function planLowEndMods(mods: ModInfo[], clientFiles: Iterable<string>): LowEndPlan {
  const client = new Set(clientFiles)
  const byFile = new Map(mods.map((m) => [m.file, m]))
  const candidates = [...client].filter((f) => byFile.has(f))
  const idToCandidate = new Map<string, string>()
  for (const f of candidates) for (const id of byFile.get(f)!.ids) idToCandidate.set(id, f)

  const keep = new Map<string, { reason: KeepReason; requiredBy?: string }>()
  const queue: string[] = []
  const keepFile = (file: string, reason: KeepReason, requiredBy?: string) => {
    if (keep.has(file)) return
    keep.set(file, { reason, requiredBy })
    queue.push(file)
  }

  for (const f of candidates) {
    const info = byFile.get(f)!
    if (info.ids.some((id) => LOW_END_PROTECTED_MOD_IDS.includes(id))) keepFile(f, 'sodium')
    else if (isProtectedByName(f)) keepFile(f, 'protected-name')
  }

  // Everything that is not a disable candidate stays enabled and may require client mods.
  const stays = mods.filter((m) => !candidates.includes(m.file))
  const requireFrom = (owner: ModInfo) => {
    for (const id of owner.required) {
      const target = idToCandidate.get(id)
      if (target && target !== owner.file) keepFile(target, 'required-by-other-mod', owner.file)
    }
  }
  for (const m of stays) requireFrom(m)
  // Transitive closure over kept client mods.
  while (queue.length) requireFrom(byFile.get(queue.shift()!)!)

  return {
    disable: candidates.filter((f) => !keep.has(f)).sort(),
    keep: [...keep].map(([file, v]) => ({ file, ...v })).sort((a, b) => a.file.localeCompare(b.file)),
  }
}

/* ---------- Sodium minimal preset (Sodium 0.8.x / 1.21.1, config/sodium-options.json) ---------- */

export const SODIUM_OPTIONS_PATH = 'config/sodium-options.json'
export const SODIUM_BACKUP_PATH = 'config/sodium-options.json.ikaria-backup'

type Json = Record<string, unknown>

/** Sodium's own defaults (used only when there is no valid file to merge into). */
export const SODIUM_DEFAULT_OPTIONS: Json = {
  quality: {
    weather_quality: 'DEFAULT',
    leaves_quality: 'DEFAULT',
    enable_vignette: true,
    use_closest_point_entity_sort: false,
  },
  advanced: {
    enable_memory_tracing: false,
    use_advanced_staging_buffers: true,
    cpu_render_ahead_limit: 3,
  },
  performance: {
    chunk_builder_threads: 0,
    chunk_build_defer_mode: 'ALWAYS',
    animate_only_visible_textures: true,
    use_entity_culling: true,
    use_fog_occlusion: true,
    use_block_face_culling: true,
    use_no_error_g_l_context: true,
    quad_splitting_mode: 'SAFE',
  },
  notifications: { has_cleared_donation_button: false, has_seen_donation_prompt: false },
  debug: { terrain_sorting_enabled: true },
}

/**
 * Cheapest valid values. Enums per Sodium source: weather/leaves DEFAULT|FANCY|FAST,
 * chunk_build_defer_mode ALWAYS|ONE_FRAME|ZERO_FRAMES, quad_splitting_mode OFF|SAFE|UNLIMITED.
 * Particles, clouds and render distance are vanilla options.txt, not Sodium's file, and are
 * deliberately left alone.
 */
export const SODIUM_LOW_END_OVERRIDES: { quality: Json; performance: Json } = {
  quality: {
    weather_quality: 'FAST',
    leaves_quality: 'FAST',
    enable_vignette: false,
  },
  performance: {
    chunk_build_defer_mode: 'ALWAYS',
    animate_only_visible_textures: true,
    use_entity_culling: true,
    use_fog_occlusion: true,
    use_block_face_culling: true,
    use_no_error_g_l_context: true,
    quad_splitting_mode: 'OFF',
  },
}

function isObject(v: unknown): v is Json {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/**
 * Merge the low-end overrides into existing options JSON text, keeping every other key
 * (threads, notifications, unknown/future keys). Invalid/empty input yields the full default
 * file with the overrides applied.
 */
export function buildLowEndSodiumOptions(existingText: string | null): string {
  let base: Json = {}
  if (existingText) {
    try {
      const parsed: unknown = JSON.parse(existingText)
      if (isObject(parsed)) base = parsed
    } catch {
      base = {}
    }
  }
  const source: Json = Object.keys(base).length ? base : structuredClone(SODIUM_DEFAULT_OPTIONS)
  const out: Json = { ...source }
  for (const section of ['quality', 'performance'] as const) {
    out[section] = {
      ...(isObject(source[section]) ? (source[section] as Json) : {}),
      ...SODIUM_LOW_END_OVERRIDES[section],
    }
  }
  return `${JSON.stringify(out, null, 2)}\n`
}
