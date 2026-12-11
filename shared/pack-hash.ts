import { createHash } from 'node:crypto'
import { nodeHashAlgorithm } from './packwiz'

/** Hash a string (index.toml text) with the pack's hash format; null if unsupported. */
export function hashText(text: string | Uint8Array, format: string | undefined): string | null {
  const algo = nodeHashAlgorithm(format)
  if (!algo) return null
  return createHash(algo).update(text).digest('hex')
}

/** true = matches, false = mismatch, null = cannot verify (unsupported format). */
export function indexMatchesPack(
  rawIndex: string,
  pack: { index: { hash: string; hashFormat: string } },
): boolean | null {
  const actual = hashText(rawIndex, pack.index.hashFormat)
  if (actual == null) return null
  return actual.toLowerCase() === pack.index.hash.toLowerCase()
}
