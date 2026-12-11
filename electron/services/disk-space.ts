import { existsSync, statfsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

/**
 * Free bytes available to the user on the disk that holds `path`. The folder may not exist
 * yet (a new install location), so we walk up to the nearest existing parent.
 * Returns null when it cannot be determined.
 */
export function freeSpaceBytes(path: string): number | null {
  let current = resolve(path)
  for (let i = 0; i < 64; i++) {
    if (existsSync(current)) {
      try {
        const s = statfsSync(current)
        return Number(s.bavail) * Number(s.bsize)
      } catch {
        return null
      }
    }
    const parent = dirname(current)
    if (parent === current) return null
    current = parent
  }
  return null
}
