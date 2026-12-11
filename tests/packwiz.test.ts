import { describe, expect, it } from 'vitest'
import {
  ALWAYS_PRESERVE,
  PRESERVE_EXISTING_PREFIXES,
  diffPackFiles,
  isClientSyncPath,
  metafileTargetPath,
  parseIndexToml,
  parseMetaToml,
  parsePackToml,
  shouldPreserve,
} from '../shared/packwiz'

const samplePack = `
name = "Aeronautics Ikaria"
author = "Poligorn"
version = "0.6.3"
pack-format = "packwiz:1.1.0"

[index]
file = "index.toml"
hash-format = "sha256"
hash = "abc123"

[versions]
minecraft = "1.21.1"
neoforge = "21.1.250"
`

const sampleIndex = `
hash-format = "sha256"

[[files]]
file = "mods/create.pw.toml"
hash = "aaa"
metafile = true

[[files]]
file = "config/foo.toml"
hash = "bbb"

[[files]]
file = "options.txt"
hash = "ccc"

[[files]]
file = ".github/workflows/release.yml"
hash = "ddd"

[[files]]
file = "servers.dat"
hash = "eee"
preserve = true
`

const sampleMeta = `
name = "Create"
filename = "create-1.21.1-6.0.10.jar"
side = "both"

[download]
url = "https://cdn.modrinth.com/data/LNytGWDc/versions/UjX6dr61/create-1.21.1-6.0.10.jar"
hash-format = "sha512"
hash = "11cc8fc0"
`

describe('packwiz parsing', () => {
  it('parses pack.toml', () => {
    const pack = parsePackToml(samplePack)
    expect(pack.name).toBe('Aeronautics Ikaria')
    expect(pack.version).toBe('0.6.3')
    expect(pack.versions.minecraft).toBe('1.21.1')
    expect(pack.versions.neoforge).toBe('21.1.250')
    expect(pack.index.file).toBe('index.toml')
  })

  it('parses index.toml and metafile flags', () => {
    const index = parseIndexToml(sampleIndex)
    expect(index.files).toHaveLength(5)
    expect(index.files[0].metafile).toBe(true)
    expect(index.files[4].preserve).toBe(true)
  })

  it('parses meta .pw.toml', () => {
    const meta = parseMetaToml(sampleMeta)
    expect(meta.filename).toBe('create-1.21.1-6.0.10.jar')
    expect(meta.download.url).toContain('modrinth')
  })
})

describe('preserve rules', () => {
  it('always preserves options.txt and servers.dat when local exists', () => {
    expect(ALWAYS_PRESERVE.has('options.txt')).toBe(true)
    expect(shouldPreserve({ file: 'options.txt', hash: 'x' }, true)).toBe(true)
    expect(shouldPreserve({ file: 'options.txt', hash: 'x' }, false)).toBe(false)
    expect(shouldPreserve({ file: 'servers.dat', hash: 'x', preserve: true }, true)).toBe(true)
  })

  it('preserves existing config/ and defaultconfigs/ paths (game mutates them)', () => {
    expect(PRESERVE_EXISTING_PREFIXES).toContain('config/')
    expect(shouldPreserve({ file: 'config/foo.toml', hash: 'pack' }, true)).toBe(true)
    expect(shouldPreserve({ file: 'config/foo.toml', hash: 'pack' }, false)).toBe(false)
    expect(shouldPreserve({ file: 'defaultconfigs/bar.toml', hash: 'pack' }, true)).toBe(true)
    // mods still hash-diffed
    expect(shouldPreserve({ file: 'mods/a.jar', hash: '1' }, true)).toBe(false)
  })

  it('filters client sync paths', () => {
    expect(isClientSyncPath('mods/a.jar')).toBe(true)
    expect(isClientSyncPath('config/a.toml')).toBe(true)
    expect(isClientSyncPath('.github/workflows/x.yml')).toBe(false)
    expect(isClientSyncPath('options.txt')).toBe(true)
  })
})

describe('hash diffing', () => {
  it('downloads changed files and deletes extra mods', () => {
    const desired = [
      { file: 'mods/a.jar', hash: '111' },
      { file: 'mods/b.jar', hash: '222' },
      { file: 'options.txt', hash: 'opt' },
    ]
    const local = new Map([
      ['mods/a.jar', '111'],
      ['mods/b.jar', 'old'],
      ['options.txt', 'user-changed'],
      ['mods/extra.jar', 'zzz'],
    ])
    const diff = diffPackFiles(desired, local, {
      allowCustomMods: false,
      localExtraMods: ['mods/extra.jar'],
    })
    expect(diff.upToDate.map((f) => f.file).sort()).toEqual(['mods/a.jar', 'options.txt'])
    expect(diff.toDownload.map((f) => f.file)).toEqual(['mods/b.jar'])
    expect(diff.toDelete).toEqual(['mods/extra.jar'])
  })

  it('keeps custom mods when allowed', () => {
    const diff = diffPackFiles([{ file: 'mods/a.jar', hash: '1' }], new Map([['mods/a.jar', '1']]), {
      allowCustomMods: true,
      localExtraMods: ['mods/extra.jar'],
    })
    expect(diff.toDelete).toEqual([])
  })

  it('cache-hit on relaunch: matching jars + modified configs are not re-downloaded', () => {
    const desired = [
      { file: 'mods/a.jar', hash: 'aaa' },
      { file: 'mods/b.jar', hash: 'bbb' },
      { file: 'config/neoforge-client.toml', hash: 'pack-config-v1' },
      { file: 'config/create-common.toml', hash: 'pack-config-v1' },
      { file: 'defaultconfigs/example.toml', hash: 'pack-dc-v1' },
      { file: 'options.txt', hash: 'pack-options' },
    ]
    // After first Minecraft launch: jars unchanged, configs rewritten by the game
    const local = new Map([
      ['mods/a.jar', 'aaa'],
      ['mods/b.jar', 'bbb'],
      ['config/neoforge-client.toml', 'game-rewrote-this'],
      ['config/create-common.toml', 'game-rewrote-this-too'],
      ['defaultconfigs/example.toml', 'also-touched'],
      ['options.txt', 'user-options'],
    ])
    const diff = diffPackFiles(desired, local)
    expect(diff.toDownload).toEqual([])
    expect(diff.upToDate.map((f) => f.file).sort()).toEqual([
      'config/create-common.toml',
      'config/neoforge-client.toml',
      'defaultconfigs/example.toml',
      'mods/a.jar',
      'mods/b.jar',
      'options.txt',
    ])
  })

  it('still downloads missing configs and changed jars', () => {
    const desired = [
      { file: 'mods/a.jar', hash: 'aaa' },
      { file: 'config/new.toml', hash: 'cfg' },
    ]
    const local = new Map([['mods/a.jar', 'old-hash']])
    const diff = diffPackFiles(desired, local)
    expect(diff.toDownload.map((f) => f.file).sort()).toEqual(['config/new.toml', 'mods/a.jar'])
  })
})

describe('metafile target', () => {
  it('maps pw.toml path to jar filename', () => {
    const meta = parseMetaToml(sampleMeta)
    expect(metafileTargetPath('mods/create.pw.toml', meta)).toBe('mods/create-1.21.1-6.0.10.jar')
  })
})
