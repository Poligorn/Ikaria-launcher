import { createWriteStream } from 'node:fs'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'

export class StalledDownloadError extends Error {
  constructor(idleMs: number) {
    super(`Скачивание зависло: нет данных ${Math.round(idleMs / 1000)} с`)
    this.name = 'TimeoutError'
  }
}

/**
 * Pipe a body into a file, failing with a TimeoutError if no chunk arrives for `idleMs`.
 * Without this a stalled connection keeps the launcher on «Скачиваем…» forever.
 */
export async function pipeToFileWithIdleTimeout(
  source: Readable,
  destPath: string,
  idleMs: number,
  signal?: AbortSignal,
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const guard = new Transform({
    transform(chunk, _enc, cb) {
      arm()
      cb(null, chunk)
    },
    flush(cb) {
      if (timer) clearTimeout(timer)
      cb()
    },
  })
  function arm() {
    if (timer) clearTimeout(timer)
    timer = setTimeout(() => guard.destroy(new StalledDownloadError(idleMs)), idleMs)
  }
  arm()
  try {
    await pipeline(source, guard, createWriteStream(destPath), { signal })
  } finally {
    if (timer) clearTimeout(timer)
  }
}
