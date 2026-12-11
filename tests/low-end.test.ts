import { describe, expect, it } from 'vitest'
import {
  SODIUM_DEFAULT_OPTIONS,
  buildLowEndSodiumOptions,
  isProtectedByName,
  parseModsToml,
  planLowEndMods,
  type ModInfo,
} from '../shared/low-end'

const mod = (file: string, ids: string[], required: string[] = []): ModInfo => ({ file, ids, required })

describe('parseModsToml', () => {
  it('reads mod ids and required dependencies only', () => {
    const toml = `
modLoader = "javafml"
[[mods]]
modId = "lamblanterns"
[[dependencies.lamblanterns]]
modId = "neoforge"
type = "required"
[[dependencies.lamblanterns]]
modId = "lambdynlights"
type = "required"
[[dependencies.lamblanterns]]
modId = "jade"
type = "optional"
[[dependencies.lamblanterns]]
modId = "badmod"
type = "incompatible"
`
    expect(parseModsToml(toml)).toEqual({
      ids: ['lamblanterns'],
      required: ['neoforge', 'lambdynlights'],
    })
  })

  it('understands the legacy mandatory flag and ignores server-only deps', () => {
    const toml = `
[[mods]]
modId = "old"
[[dependencies.old]]
modId = "a"
mandatory = true
[[dependencies.old]]
modId = "b"
mandatory = false
[[dependencies.old]]
modId = "c"
type = "required"
side = "SERVER"
`
    expect(parseModsToml(toml).required).toEqual(['a'])
  })

  it('falls back to a regex scan for templated (invalid) TOML', () => {
    const toml = `
[[mods]]
modId = "tpl"
version = \${file.jarVersion}
[[dependencies.tpl]]
modId = "dep"
type = "required"
`
    expect(parseModsToml(toml)).toEqual({ ids: ['tpl'], required: ['dep'] })
  })
})

describe('planLowEndMods', () => {
  it('disables plain client mods', () => {
    const plan = planLowEndMods(
      [mod('iris.jar', ['iris']), mod('xaero.jar', ['xaerominimap']), mod('create.jar', ['create'])],
      ['iris.jar', 'xaero.jar'],
    )
    expect(plan.disable).toEqual(['iris.jar', 'xaero.jar'])
    expect(plan.keep).toEqual([])
  })

  it('never disables Sodium (by mod id), even under a different file name', () => {
    const plan = planLowEndMods([mod('weird-name.jar', ['sodium'])], ['weird-name.jar'])
    expect(plan.disable).toEqual([])
    expect(plan.keep).toEqual([{ file: 'weird-name.jar', reason: 'sodium', requiredBy: undefined }])
  })

  it('keeps Sodium and CustomSkinLoader by file name (jars without metadata)', () => {
    expect(isProtectedByName('sodium-neoforge-0.8.12+mc1.21.1.jar')).toBe(true)
    expect(isProtectedByName('CustomSkinLoader_ForgeV2-14.27.jar')).toBe(true)
    expect(isProtectedByName('iris-neoforge.jar')).toBe(false)
    const plan = planLowEndMods(
      [mod('sodium-x.jar', []), mod('CustomSkinLoader_1.jar', []), mod('iris.jar', ['iris'])],
      ['sodium-x.jar', 'CustomSkinLoader_1.jar', 'iris.jar'],
    )
    expect(plan.disable).toEqual(['iris.jar'])
    expect(plan.keep.map((k) => k.file)).toEqual(['CustomSkinLoader_1.jar', 'sodium-x.jar'])
  })

  it('keeps a client mod required by a both-side mod (lamblanterns -> lambdynlights)', () => {
    const plan = planLowEndMods(
      [mod('lamblanterns.jar', ['lamblanterns'], ['lambdynlights']), mod('lambdynlights.jar', ['lambdynlights'])],
      ['lambdynlights.jar'],
    )
    expect(plan.disable).toEqual([])
    expect(plan.keep).toEqual([
      { file: 'lambdynlights.jar', reason: 'required-by-other-mod', requiredBy: 'lamblanterns.jar' },
    ])
  })

  it('resolves dependencies transitively among client mods', () => {
    const mods = [
      mod('base.jar', ['base'], ['mid']),
      mod('mid.jar', ['mid'], ['leaf']),
      mod('leaf.jar', ['leaf']),
      mod('free.jar', ['free']),
    ]
    const plan = planLowEndMods(mods, ['mid.jar', 'leaf.jar', 'free.jar'])
    expect(plan.disable).toEqual(['free.jar'])
    expect(plan.keep.map((k) => k.file)).toEqual(['leaf.jar', 'mid.jar'])
  })

  it('keeps what Sodium itself requires', () => {
    const plan = planLowEndMods(
      [mod('sodium.jar', ['sodium'], ['sodiumlib']), mod('sodiumlib.jar', ['sodiumlib'])],
      ['sodium.jar', 'sodiumlib.jar'],
    )
    expect(plan.disable).toEqual([])
  })

  it('ignores pack client files that are not installed', () => {
    expect(planLowEndMods([mod('a.jar', ['a'])], ['ghost.jar']).disable).toEqual([])
  })
})

describe('buildLowEndSodiumOptions', () => {
  const parse = (s: string) => JSON.parse(s) as Record<string, Record<string, unknown>>

  it('writes a full valid file with minimal values when none exists', () => {
    const out = parse(buildLowEndSodiumOptions(null))
    expect(out.quality).toMatchObject({ weather_quality: 'FAST', leaves_quality: 'FAST', enable_vignette: false })
    expect(out.performance).toMatchObject({ quad_splitting_mode: 'OFF', chunk_build_defer_mode: 'ALWAYS' })
    expect(Object.keys(out)).toEqual(Object.keys(SODIUM_DEFAULT_OPTIONS))
  })

  it('only uses enum values Sodium 0.8 accepts', () => {
    const out = parse(buildLowEndSodiumOptions(null))
    expect(['DEFAULT', 'FANCY', 'FAST']).toContain(out.quality.weather_quality)
    expect(['DEFAULT', 'FANCY', 'FAST']).toContain(out.quality.leaves_quality)
    expect(['OFF', 'SAFE', 'UNLIMITED']).toContain(out.performance.quad_splitting_mode)
    expect(['ALWAYS', 'ONE_FRAME', 'ZERO_FRAMES']).toContain(out.performance.chunk_build_defer_mode)
  })

  it('keeps every other key of the user file', () => {
    const existing = JSON.stringify({
      quality: { weather_quality: 'FANCY', leaves_quality: 'FANCY', enable_vignette: true, custom: 1 },
      advanced: { cpu_render_ahead_limit: 9 },
      performance: { chunk_builder_threads: 3, quad_splitting_mode: 'UNLIMITED' },
      future_section: { a: 1 },
    })
    const out = parse(buildLowEndSodiumOptions(existing))
    expect(out.quality).toEqual({ weather_quality: 'FAST', leaves_quality: 'FAST', enable_vignette: false, custom: 1 })
    expect(out.advanced).toEqual({ cpu_render_ahead_limit: 9 })
    expect(out.performance.chunk_builder_threads).toBe(3)
    expect(out.performance.quad_splitting_mode).toBe('OFF')
    expect(out.future_section).toEqual({ a: 1 })
  })

  it('falls back to defaults for invalid or empty files', () => {
    for (const bad of ['', '{not json', '[]', '"x"', '{}']) {
      const out = parse(buildLowEndSodiumOptions(bad))
      expect(out.quality.weather_quality).toBe('FAST')
      expect(out.advanced).toBeDefined()
    }
  })

  it('is idempotent', () => {
    const once = buildLowEndSodiumOptions(null)
    expect(buildLowEndSodiumOptions(once)).toBe(once)
  })
})
