import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, describe, expect, it } from 'vitest'
import { bufferSource, fileSource, readZipEntry } from '../shared/zip-read'
import { makeZip } from './helpers/zip'

const dir = mkdtempSync(join(tmpdir(), 'zip-read-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

describe('readZipEntry', () => {
  const zip = makeZip([
    { name: 'a.txt', data: 'stored text' },
    { name: 'META-INF/neoforge.mods.toml', data: 'modId="x"\n'.repeat(50), deflate: true },
  ])

  it('reads stored and deflated entries', async () => {
    expect((await readZipEntry(bufferSource(zip), 'a.txt'))?.toString()).toBe('stored text')
    const deflated = await readZipEntry(bufferSource(zip), 'META-INF/neoforge.mods.toml')
    expect(deflated?.toString()).toBe('modId="x"\n'.repeat(50))
  })

  it('returns null for a missing entry', async () => {
    expect(await readZipEntry(bufferSource(zip), 'nope.txt')).toBeNull()
  })

  it('returns null for non-zip or truncated data', async () => {
    expect(await readZipEntry(bufferSource(Buffer.from('not a zip at all, just text')), 'a.txt')).toBeNull()
    expect(await readZipEntry(bufferSource(Buffer.alloc(5)), 'a.txt')).toBeNull()
    expect(await readZipEntry(bufferSource(zip.subarray(0, zip.length - 10)), 'a.txt')).toBeNull()
  })

  it('reads from a file on disk', async () => {
    const path = join(dir, 'x.jar')
    writeFileSync(path, zip)
    const src = await fileSource(path)
    try {
      expect((await readZipEntry(src, 'a.txt'))?.toString()).toBe('stored text')
    } finally {
      await src.close()
    }
  })
})
