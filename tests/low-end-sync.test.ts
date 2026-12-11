import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeModJar } from './helpers/zip'

const root = vi.hoisted(() => ({ dir: '' }))
vi.mock('electron', () => ({ app: { getPath: () => root.dir } }))

import { syncPackwiz } from '../electron/services/packwiz-sync'
import { applyLowEndMode } from '../electron/services/low-end-mode'

const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest('hex')
const BASE = 'https://pack.test/'

interface Mod {
  name: string
  side: 'client' | 'both'
  jar: Buffer
}

function buildPack(mods: Mod[], version = '1.0.0') {
  const files = new Map<string, Buffer | string>()
  const entries: string[] = []
  for (const m of mods) {
    const meta = `name = "${m.name}"
filename = "${m.name}.jar"
side = "${m.side}"

[download]
url = "${BASE}jars/${m.name}.jar"
hash-format = "sha256"
hash = "${sha256(m.jar)}"
`
    files.set(`mods/${m.name}.pw.toml`, meta)
    files.set(`jars/${m.name}.jar`, m.jar)
    entries.push(`[[files]]\nfile = "mods/${m.name}.pw.toml"\nhash = "${sha256(meta)}"\nmetafile = true\n`)
  }
  const index = `hash-format = "sha256"\n\n${entries.join('\n')}`
  files.set('index.toml', index)
  files.set(
    'pack.toml',
    `name = "t"\nauthor = "t"\nversion = "${version}"\npack-format = "packwiz:1.1.0"\n\n[index]\nfile = "index.toml"\nhash-format = "sha256"\nhash = "${sha256(index)}"\n\n[versions]\nminecraft = "1.21.1"\nneoforge = "21.1.250"\n`,
  )
  return files
}

let served = new Map<string, Buffer | string>()
const requested: string[] = []
const realFetch = globalThis.fetch

beforeAll(() => {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input)
    requested.push(url)
    const body = served.get(url.replace(BASE, '').split('?')[0])
    if (body === undefined) return new Response('nf', { status: 404 })
    return new Response(typeof body === 'string' ? body : new Uint8Array(body), { status: 200 })
  }) as typeof fetch
})
afterAll(() => {
  globalThis.fetch = realFetch
})

let gameDir: string
let instance: string
beforeEach(() => {
  root.dir = mkdtempSync(join(tmpdir(), 'low-end-sync-'))
  gameDir = join(root.dir, 'game')
  instance = join(gameDir, 'instances', 'ikaria')
  requested.length = 0
})
afterEach(() => rmSync(root.dir, { recursive: true, force: true }))

const sync = (lowEndMode: boolean) =>
  syncPackwiz({ packTomlUrl: `${BASE}pack.toml`, gameDir, lowEndMode })
const jarDownloads = () => requested.filter((u) => u.includes('/jars/'))
const modFiles = () => readdirSync(join(instance, 'mods')).sort()

const iris = { name: 'iris', side: 'client', jar: makeModJar('iris') } satisfies Mod
const sodium = { name: 'sodium-neoforge', side: 'client', jar: makeModJar('sodium') } satisfies Mod
const create = { name: 'create', side: 'both', jar: makeModJar('create') } satisfies Mod

describe('Packwiz sync with «Режим для слабых ПК»', () => {
  it('reports the client mods of the pack and stores them in installed.json', async () => {
    served = buildPack([iris, sodium, create])
    const res = await sync(false)
    expect([...res.clientMods].sort()).toEqual(['mods/iris.jar', 'mods/sodium-neoforge.jar'])
    const meta = JSON.parse(readFileSync(join(instance, 'installed.json'), 'utf8')) as { clientMods?: string[] }
    expect([...(meta.clientMods ?? [])].sort()).toEqual(['mods/iris.jar', 'mods/sodium-neoforge.jar'])
  })

  it('does not re-download client mods that were renamed to .jar.disabled', async () => {
    served = buildPack([iris, sodium, create])
    const first = await sync(true)
    await applyLowEndMode({ instanceDir: instance, enabled: true, clientMods: first.clientMods })
    expect(modFiles()).toEqual(['create.jar', 'iris.jar.disabled', 'sodium-neoforge.jar'])

    requested.length = 0
    const second = await sync(true)
    expect(second.downloaded).toBe(0)
    expect(jarDownloads()).toEqual([])
    expect(modFiles()).toEqual(['create.jar', 'iris.jar.disabled', 'sodium-neoforge.jar'])
  })

  it('without low-end mode sync fetches a missing jar again (disabled copy is not trusted)', async () => {
    served = buildPack([iris, sodium, create])
    const first = await sync(true)
    await applyLowEndMode({ instanceDir: instance, enabled: true, clientMods: first.clientMods })
    requested.length = 0
    const res = await sync(false)
    expect(res.downloaded).toBe(1)
    expect(modFiles()).toEqual(['create.jar', 'iris.jar', 'sodium-neoforge.jar']) // stale .disabled dropped
  })

  it('replaces a disabled jar whose hash no longer matches the pack, then disables it again', async () => {
    served = buildPack([iris, sodium, create])
    const first = await sync(true)
    await applyLowEndMode({ instanceDir: instance, enabled: true, clientMods: first.clientMods })

    const irisV2 = { ...iris, jar: makeModJar('iris', ['sodium'], true) }
    served = buildPack([irisV2, sodium, create], '1.0.1')
    requested.length = 0
    const second = await sync(true)
    expect(jarDownloads()).toHaveLength(1)
    expect(modFiles()).toContain('iris.jar')
    expect(modFiles()).not.toContain('iris.jar.disabled')

    await applyLowEndMode({ instanceDir: instance, enabled: true, clientMods: second.clientMods })
    expect(modFiles()).toEqual(['create.jar', 'iris.jar.disabled', 'sodium-neoforge.jar'])
    expect(readFileSync(join(instance, 'mods', 'iris.jar.disabled')).equals(irisV2.jar)).toBe(true)
  })

  it('removes the .disabled copy of a mod that left the pack', async () => {
    served = buildPack([iris, sodium, create])
    const first = await sync(true)
    await applyLowEndMode({ instanceDir: instance, enabled: true, clientMods: first.clientMods })

    served = buildPack([sodium, create], '1.0.1')
    await sync(true)
    expect(modFiles()).toEqual(['create.jar', 'sodium-neoforge.jar'])
  })

  it('turning the mode off restores jars without any download', async () => {
    served = buildPack([iris, sodium, create])
    const first = await sync(true)
    await applyLowEndMode({ instanceDir: instance, enabled: true, clientMods: first.clientMods })
    requested.length = 0
    await applyLowEndMode({ instanceDir: instance, enabled: false, clientMods: first.clientMods })
    const res = await sync(false)
    expect(res.downloaded).toBe(0)
    expect(jarDownloads()).toEqual([])
    expect(existsSync(join(instance, 'mods', 'iris.jar'))).toBe(true)
  })
})
