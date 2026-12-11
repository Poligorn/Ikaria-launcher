import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  applyLowEndMode,
  removeDisabledTwin,
  resolveLocalPackFile,
} from '../electron/services/low-end-mode'
import { SODIUM_BACKUP_PATH, SODIUM_OPTIONS_PATH } from '../shared/low-end'
import { makeModJar } from './helpers/zip'

let dir: string
const mods = () => join(dir, 'mods')
const listMods = () => readdirSync(mods()).sort()
const sodiumFile = () => join(dir, SODIUM_OPTIONS_PATH)
const backupFile = () => join(dir, SODIUM_BACKUP_PATH)
const readSodium = () => JSON.parse(readFileSync(sodiumFile(), 'utf8')) as Record<string, Record<string, unknown>>

function putJar(name: string, modId: string, requires: string[] = []) {
  writeFileSync(join(mods(), name), makeModJar(modId, requires, name.length % 2 === 0))
}

const CLIENT = ['mods/iris.jar', 'mods/xaero.jar', 'mods/sodium-neoforge.jar', 'mods/lambdynlights.jar']

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'low-end-'))
  mkdirSync(mods(), { recursive: true })
  mkdirSync(join(dir, 'config'), { recursive: true })
  putJar('create.jar', 'create')
  putJar('lamblanterns.jar', 'lamblanterns', ['lambdynlights'])
  putJar('iris.jar', 'iris')
  putJar('xaero.jar', 'xaerominimap')
  putJar('sodium-neoforge.jar', 'sodium')
  putJar('lambdynlights.jar', 'lambdynlights')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('applyLowEndMode: client mods', () => {
  it('renames client mods to .jar.disabled, keeping Sodium and required dependencies', async () => {
    const res = await applyLowEndMode({ instanceDir: dir, enabled: true, clientMods: CLIENT })
    expect(res.errors).toEqual([])
    expect(res.disabled.sort()).toEqual(['iris.jar', 'xaero.jar'])
    expect(listMods()).toEqual([
      'create.jar',
      'lamblanterns.jar',
      'lambdynlights.jar',
      'iris.jar.disabled',
      'sodium-neoforge.jar',
      'xaero.jar.disabled',
    ].sort())
    expect(res.kept.map((k) => `${k.file}:${k.reason}`).sort()).toEqual([
      'lambdynlights.jar:required-by-other-mod',
      'sodium-neoforge.jar:sodium',
    ])
  })

  it('never touches mods the pack does not mark as client', async () => {
    await applyLowEndMode({ instanceDir: dir, enabled: true, clientMods: ['mods/iris.jar'] })
    expect(existsSync(join(mods(), 'create.jar'))).toBe(true)
    expect(existsSync(join(mods(), 'xaero.jar'))).toBe(true)
  })

  it('is idempotent', async () => {
    await applyLowEndMode({ instanceDir: dir, enabled: true, clientMods: CLIENT })
    const before = listMods()
    const again = await applyLowEndMode({ instanceDir: dir, enabled: true, clientMods: CLIENT })
    expect(again.errors).toEqual([])
    expect(listMods()).toEqual(before)
  })

  it('restores every disabled mod when turned off', async () => {
    await applyLowEndMode({ instanceDir: dir, enabled: true, clientMods: CLIENT })
    const res = await applyLowEndMode({ instanceDir: dir, enabled: false, clientMods: CLIENT })
    expect(res.restored.sort()).toEqual(['iris.jar', 'xaero.jar'])
    expect(listMods().some((f) => f.endsWith('.disabled'))).toBe(false)
    expect(existsSync(join(dir, 'lowend-state.json'))).toBe(false)
  })

  it('restores from the state file even when the client list is unknown', async () => {
    await applyLowEndMode({ instanceDir: dir, enabled: true, clientMods: CLIENT })
    await applyLowEndMode({ instanceDir: dir, enabled: false })
    expect(listMods().some((f) => f.endsWith('.disabled'))).toBe(false)
  })

  it('without a client list enabling only applies Sodium options and flags modsSkipped', async () => {
    const res = await applyLowEndMode({ instanceDir: dir, enabled: true })
    expect(res.modsSkipped).toBe(true)
    expect(res.sodium).toBe('applied')
    expect(listMods().some((f) => f.endsWith('.disabled'))).toBe(false)
  })

  it('re-enables a mod that became protected after a pack update', async () => {
    await applyLowEndMode({ instanceDir: dir, enabled: true, clientMods: CLIENT })
    // the pack now ships a both-side mod that requires iris
    putJar('needsiris.jar', 'needsiris', ['iris'])
    const res = await applyLowEndMode({ instanceDir: dir, enabled: true, clientMods: CLIENT })
    expect(res.restored).toEqual(['iris.jar'])
    expect(existsSync(join(mods(), 'iris.jar'))).toBe(true)
    expect(existsSync(join(mods(), 'xaero.jar.disabled'))).toBe(true)
  })

  it('a freshly downloaded jar wins over a stale .disabled copy on restore', async () => {
    writeFileSync(join(mods(), 'iris.jar.disabled'), 'old')
    const res = await applyLowEndMode({ instanceDir: dir, enabled: false, clientMods: CLIENT })
    expect(res.errors).toEqual([])
    expect(existsSync(join(mods(), 'iris.jar.disabled'))).toBe(false)
    expect(readFileSync(join(mods(), 'iris.jar')).length).toBeGreaterThan(3)
  })

  it('works when the mods folder does not exist', async () => {
    rmSync(mods(), { recursive: true })
    const res = await applyLowEndMode({ instanceDir: dir, enabled: true, clientMods: CLIENT })
    expect(res.errors).toEqual([])
  })
})

describe('applyLowEndMode: sodium-options.json', () => {
  const USER = {
    quality: { weather_quality: 'FANCY', leaves_quality: 'FANCY', enable_vignette: true },
    performance: { chunk_builder_threads: 2, quad_splitting_mode: 'SAFE' },
    advanced: { cpu_render_ahead_limit: 5 },
  }

  it('backs up the user file once and writes the minimal preset', async () => {
    writeFileSync(sodiumFile(), JSON.stringify(USER))
    const res = await applyLowEndMode({ instanceDir: dir, enabled: true, clientMods: CLIENT })
    expect(res.sodium).toBe('applied')
    expect(JSON.parse(readFileSync(backupFile(), 'utf8'))).toEqual(USER)
    const now = readSodium()
    expect(now.quality).toMatchObject({ weather_quality: 'FAST', leaves_quality: 'FAST', enable_vignette: false })
    expect(now.performance).toMatchObject({ chunk_builder_threads: 2, quad_splitting_mode: 'OFF' })
    expect(now.advanced).toEqual({ cpu_render_ahead_limit: 5 })
  })

  it('does not overwrite an existing backup on repeated applies', async () => {
    writeFileSync(sodiumFile(), JSON.stringify(USER))
    await applyLowEndMode({ instanceDir: dir, enabled: true, clientMods: CLIENT })
    await applyLowEndMode({ instanceDir: dir, enabled: true, clientMods: CLIENT })
    expect(JSON.parse(readFileSync(backupFile(), 'utf8'))).toEqual(USER)
  })

  it('keeps a pre-existing backup file instead of replacing it', async () => {
    writeFileSync(backupFile(), '{"quality":{"enable_vignette":true,"marker":1}}')
    writeFileSync(sodiumFile(), JSON.stringify(USER))
    await applyLowEndMode({ instanceDir: dir, enabled: true, clientMods: CLIENT })
    expect(readFileSync(backupFile(), 'utf8')).toContain('marker')
  })

  it('restores the original file and removes the backup on disable', async () => {
    writeFileSync(sodiumFile(), JSON.stringify(USER))
    await applyLowEndMode({ instanceDir: dir, enabled: true, clientMods: CLIENT })
    const res = await applyLowEndMode({ instanceDir: dir, enabled: false, clientMods: CLIENT })
    expect(res.sodium).toBe('restored')
    expect(JSON.parse(readFileSync(sodiumFile(), 'utf8'))).toEqual(USER)
    expect(existsSync(backupFile())).toBe(false)
  })

  it('removes the applied file on disable when none existed before', async () => {
    const on = await applyLowEndMode({ instanceDir: dir, enabled: true, clientMods: CLIENT })
    expect(on.sodium).toBe('applied')
    expect(existsSync(backupFile())).toBe(false)
    expect(readSodium().quality.weather_quality).toBe('FAST')
    const off = await applyLowEndMode({ instanceDir: dir, enabled: false, clientMods: CLIENT })
    expect(off.sodium).toBe('removed')
    expect(existsSync(sodiumFile())).toBe(false)
  })

  it('re-applies the preset every time (Sodium may rewrite the file in-game)', async () => {
    await applyLowEndMode({ instanceDir: dir, enabled: true, clientMods: CLIENT })
    const cfg = readSodium()
    cfg.quality.weather_quality = 'FANCY'
    writeFileSync(sodiumFile(), JSON.stringify(cfg))
    await applyLowEndMode({ instanceDir: dir, enabled: true, clientMods: CLIENT })
    expect(readSodium().quality.weather_quality).toBe('FAST')
  })

  it('disable with nothing applied is a no-op', async () => {
    writeFileSync(sodiumFile(), JSON.stringify(USER))
    const res = await applyLowEndMode({ instanceDir: dir, enabled: false, clientMods: CLIENT })
    expect(res.sodium).toBe('unchanged')
    expect(JSON.parse(readFileSync(sodiumFile(), 'utf8'))).toEqual(USER)
  })

  it('handles a corrupt user file: backs it up and writes valid defaults', async () => {
    writeFileSync(sodiumFile(), '{ oops')
    await applyLowEndMode({ instanceDir: dir, enabled: true, clientMods: CLIENT })
    expect(readFileSync(backupFile(), 'utf8')).toBe('{ oops')
    expect(readSodium().quality.weather_quality).toBe('FAST')
    await applyLowEndMode({ instanceDir: dir, enabled: false, clientMods: CLIENT })
    expect(readFileSync(sodiumFile(), 'utf8')).toBe('{ oops')
  })
})

describe('Packwiz sync helpers', () => {
  it('resolveLocalPackFile uses the .disabled copy only in low-end mode', async () => {
    await applyLowEndMode({ instanceDir: dir, enabled: true, clientMods: CLIENT })
    expect(resolveLocalPackFile(dir, 'mods/iris.jar', true)).toBe(join(mods(), 'iris.jar.disabled'))
    expect(resolveLocalPackFile(dir, 'mods/iris.jar', false)).toBeNull()
    expect(resolveLocalPackFile(dir, 'mods/create.jar', false)).toBe(join(mods(), 'create.jar'))
    expect(resolveLocalPackFile(dir, 'config/none.toml', true)).toBeNull()
  })

  it('removeDisabledTwin deletes only the .disabled sibling', () => {
    writeFileSync(join(mods(), 'iris.jar.disabled'), 'x')
    removeDisabledTwin(dir, 'mods/iris.jar')
    expect(existsSync(join(mods(), 'iris.jar.disabled'))).toBe(false)
    expect(existsSync(join(mods(), 'iris.jar'))).toBe(true)
    removeDisabledTwin(dir, 'config/a.toml') // not a jar: no-op, no throw
  })
})
