import { mkdtempSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { pipeToFileWithIdleTimeout } from '../shared/download'
import { fetchWithRetry } from '../shared/http'
import { hashText, indexMatchesPack } from '../shared/pack-hash'
import {
  comparePackVersions,
  computeManagedRemovals,
  nodeHashAlgorithm,
  safeRelativePath,
} from '../shared/packwiz'

describe('safeRelativePath', () => {
  it('accepts normal pack paths and normalises separators', () => {
    expect(safeRelativePath('mods/a.jar')).toBe('mods/a.jar')
    expect(safeRelativePath('config\\sub\\x.toml')).toBe('config/sub/x.toml')
  })
  it.each(['../evil.jar', 'mods/../../evil', '/etc/passwd', 'C:\\Windows\\x', 'mods//a.jar', './a', '', 'a\0b'])(
    'rejects %j',
    (p) => {
      expect(safeRelativePath(p)).toBeNull()
    },
  )
})

describe('hash helpers', () => {
  it('maps supported formats and returns null for murmur2', () => {
    expect(nodeHashAlgorithm('sha512')).toBe('sha512')
    expect(nodeHashAlgorithm(undefined)).toBe('sha256')
    expect(nodeHashAlgorithm('murmur2')).toBeNull()
  })

  it('verifies index.toml against pack.toml hash', () => {
    const raw = 'hash-format = "sha256"\n'
    const hash = hashText(raw, 'sha256')!
    expect(indexMatchesPack(raw, { index: { hash, hashFormat: 'sha256' } })).toBe(true)
    expect(indexMatchesPack(raw + 'x', { index: { hash, hashFormat: 'sha256' } })).toBe(false)
    expect(indexMatchesPack(raw, { index: { hash: '1', hashFormat: 'murmur2' } })).toBeNull()
  })
})

describe('managed file removal', () => {
  it('removes files that the previous sync installed but the new pack dropped', () => {
    const out = computeManagedRemovals(
      ['mods/old.jar', 'mods/keep.jar', 'kubejs/server_scripts/gone.js', 'config/removed.toml'],
      ['mods/keep.jar', 'mods/new.jar'],
    )
    expect(out.sort()).toEqual(['config/removed.toml', 'kubejs/server_scripts/gone.js', 'mods/old.jar'])
  })
  it('never touches user files, options.txt, servers.dat or unsafe paths', () => {
    const out = computeManagedRemovals(
      ['options.txt', 'servers.dat', '../outside', 'saves/world/level.dat', 'screenshots/a.png'],
      [],
    )
    expect(out).toEqual([])
  })
  it('does nothing on first sync (no previous list)', () => {
    expect(computeManagedRemovals(undefined, ['mods/a.jar'])).toEqual([])
  })
})

describe('pack update comparison', () => {
  it('flags any version difference, including downgrades on dev', () => {
    expect(comparePackVersions('0.6.3', '0.6.4').available).toBe(true)
    expect(comparePackVersions('0.6.4', '0.6.3').available).toBe(true)
    expect(comparePackVersions('0.6.3', '0.6.3').available).toBe(false)
    expect(comparePackVersions(undefined, '0.6.3')).toEqual({
      installed: undefined,
      latest: '0.6.3',
      available: true,
    })
  })
})

describe('network timeouts', () => {
  it('fetchWithRetry times out a request that never answers and retries', async () => {
    let calls = 0
    const fetchImpl = ((_url: string, init?: RequestInit) => {
      calls++
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
      })
    }) as unknown as typeof fetch
    await expect(
      fetchWithRetry('https://x.test/a', {}, { fetchImpl, timeoutMs: 20, retries: 2, baseDelayMs: 1, maxDelayMs: 2 }),
    ).rejects.toMatchObject({ name: 'TimeoutError' })
    expect(calls).toBe(2)
  })

  it('a user abort is not retried', async () => {
    const ctrl = new AbortController()
    let calls = 0
    const fetchImpl = ((_url: string, init?: RequestInit) => {
      calls++
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(init.signal!.reason))
      })
    }) as unknown as typeof fetch
    const p = fetchWithRetry('https://x.test/a', {}, { fetchImpl, signal: ctrl.signal, timeoutMs: 5000, retries: 5 })
    setTimeout(() => ctrl.abort(), 10)
    await expect(p).rejects.toMatchObject({ name: 'AbortError' })
    expect(calls).toBe(1)
  })

  it('pipeToFileWithIdleTimeout fails a stalled body with TimeoutError', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ikaria-dl-'))
    const src = new PassThrough()
    src.write('abc') // then never ends
    await expect(pipeToFileWithIdleTimeout(src, join(dir, 'x.part'), 50)).rejects.toMatchObject({
      name: 'TimeoutError',
    })
  })

  it('pipeToFileWithIdleTimeout writes a healthy body', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ikaria-dl-'))
    const dest = join(dir, 'ok.bin')
    const src = new PassThrough()
    const p = pipeToFileWithIdleTimeout(src, dest, 1000)
    src.write('hello ')
    src.end('world')
    await p
    expect(existsSync(dest)).toBe(true)
    expect(readFileSync(dest, 'utf8')).toBe('hello world')
  })
})
