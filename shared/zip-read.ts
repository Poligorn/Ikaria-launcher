import { promises as fs } from 'node:fs'
import { inflateRawSync } from 'node:zlib'

/** Minimal random-access source so the reader works on files and on in-memory buffers (tests). */
export interface RandomAccess {
  size: number
  read(offset: number, length: number): Promise<Buffer>
}

const EOCD_SIG = 0x06054b50
const CEN_SIG = 0x02014b50
const MAX_ENTRY_BYTES = 8 * 1024 * 1024

export function bufferSource(buf: Buffer): RandomAccess {
  return { size: buf.length, read: async (o, l) => buf.subarray(o, o + l) }
}

/** Open a file as RandomAccess; call `close()` when done. */
export async function fileSource(path: string): Promise<RandomAccess & { close(): Promise<void> }> {
  const handle = await fs.open(path, 'r')
  const { size } = await handle.stat()
  return {
    size,
    async read(offset, length) {
      const buf = Buffer.alloc(length)
      const { bytesRead } = await handle.read(buf, 0, length, offset)
      return buf.subarray(0, bytesRead)
    },
    close: () => handle.close(),
  }
}

/**
 * Read one entry of a ZIP/JAR (stored or deflated) without unpacking the archive.
 * Returns null when the entry is missing or the archive is unsupported (zip64, encrypted).
 */
export async function readZipEntry(src: RandomAccess, entryName: string): Promise<Buffer | null> {
  if (src.size < 22) return null
  const tailLen = Math.min(src.size, 22 + 0xffff)
  const tail = await src.read(src.size - tailLen, tailLen)
  let eocd = -1
  for (let i = tail.length - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === EOCD_SIG) {
      eocd = i
      break
    }
  }
  if (eocd < 0) return null
  const cdSize = tail.readUInt32LE(eocd + 12)
  const cdOffset = tail.readUInt32LE(eocd + 16)
  if (cdSize === 0xffffffff || cdOffset === 0xffffffff) return null
  const cd = await src.read(cdOffset, cdSize)

  let p = 0
  while (p + 46 <= cd.length && cd.readUInt32LE(p) === CEN_SIG) {
    const flags = cd.readUInt16LE(p + 8)
    const method = cd.readUInt16LE(p + 10)
    const compSize = cd.readUInt32LE(p + 20)
    const uncompSize = cd.readUInt32LE(p + 24)
    const nameLen = cd.readUInt16LE(p + 28)
    const extraLen = cd.readUInt16LE(p + 30)
    const commentLen = cd.readUInt16LE(p + 32)
    const localOffset = cd.readUInt32LE(p + 42)
    const name = cd.toString('utf8', p + 46, p + 46 + nameLen)
    if (name === entryName) {
      if (flags & 1 || uncompSize > MAX_ENTRY_BYTES || compSize === 0xffffffff) return null
      const local = await src.read(localOffset, 30)
      if (local.length < 30) return null
      const dataStart = localOffset + 30 + local.readUInt16LE(26) + local.readUInt16LE(28)
      const data = await src.read(dataStart, compSize)
      if (method === 0) return data
      if (method === 8) return inflateRawSync(data)
      return null
    }
    p += 46 + nameLen + extraLen + commentLen
  }
  return null
}
