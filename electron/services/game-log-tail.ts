import { promises as fs } from 'node:fs'
import {
  GAME_LOG_TAIL_LINES,
  sanitizeGameLogLine,
  tailLines,
  type GameLogEvent,
  type GameLogLine,
} from '../../shared/game-log'

const INITIAL_BYTES = 256 * 1024
/** A burst bigger than this is not replayed line by line: we jump to the tail instead. */
const MAX_CHUNK_BYTES = 1024 * 1024
const DEFAULT_POLL_MS = 400

/**
 * Split `chunk` (appended to the incomplete `pending` bytes) into complete lines.
 * Works on bytes so a multi-byte UTF-8 character cut by a read boundary is not corrupted.
 */
export function splitBufferLines(
  pending: Buffer,
  chunk: Buffer,
): { lines: string[]; pending: Buffer } {
  const data = pending.length ? Buffer.concat([pending, chunk]) : chunk
  const lines: string[] = []
  let start = 0
  for (let i = data.indexOf(0x0a); i !== -1; i = data.indexOf(0x0a, start)) {
    lines.push(data.subarray(start, i).toString('utf8'))
    start = i + 1
  }
  return { lines, pending: Buffer.from(data.subarray(start)) }
}

export interface GameLogTailerOptions {
  path: string
  onEvent: (event: GameLogEvent) => void
  /**
   * Ignore a file last modified before this time (epoch ms). At launch `latest.log` still holds
   * the previous run until the game rotates it; we must not show that stale content.
   */
  notBefore?: number
  pollMs?: number
  maxLines?: number
}

/**
 * Follows a log file that may not exist yet, may be rotated (replaced by a new file) or
 * truncated. Polls with stat + short-lived reads instead of long-lived handles/fs.watch, so
 * there is nothing to leak or lock on Windows; `stop()` just clears the timer.
 */
export class GameLogTailer {
  private timer: ReturnType<typeof setInterval> | null = null
  private stopped = true
  private ticking = false
  private fileKey: string | null = null
  private offset = 0
  private pending: Buffer = Buffer.alloc(0)
  private lines: GameLogLine[] = []
  private nextId = 1
  private epoch = 0
  private readonly pollMs: number
  private readonly maxLines: number

  constructor(private readonly options: GameLogTailerOptions) {
    this.pollMs = options.pollMs ?? DEFAULT_POLL_MS
    this.maxLines = options.maxLines ?? GAME_LOG_TAIL_LINES
  }

  get isRunning(): boolean {
    return !this.stopped
  }

  start(): void {
    if (!this.stopped) return
    this.stopped = false
    void this.tick()
    this.timer = setInterval(() => void this.tick(), this.pollMs)
    this.timer.unref?.()
  }

  stop(): void {
    this.stopped = true
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  snapshot(): { epoch: number; lines: GameLogLine[] } {
    return { epoch: this.epoch, lines: [...this.lines] }
  }

  /** One polling step (public so tests can drive it deterministically). */
  async tick(): Promise<void> {
    if (this.stopped || this.ticking) return
    this.ticking = true
    try {
      await this.poll()
    } catch {
      /* file vanished/locked between stat and read: try again on the next tick */
    } finally {
      this.ticking = false
    }
  }

  private async poll(): Promise<void> {
    let stat: Awaited<ReturnType<typeof fs.stat>> | null
    try {
      stat = await fs.stat(this.options.path)
    } catch {
      stat = null
    }
    const stale =
      stat !== null &&
      this.fileKey === null &&
      this.options.notBefore !== undefined &&
      stat.mtimeMs < this.options.notBefore
    if (!stat || !stat.isFile() || stale) {
      if (this.fileKey !== null) this.detach() // was attached, file is gone
      return
    }

    const key = `${stat.ino}:${Math.round(stat.birthtimeMs)}`
    const replaced = this.fileKey !== null && (key !== this.fileKey || stat.size < this.offset)
    if (this.fileKey === null || replaced || stat.size - this.offset > MAX_CHUNK_BYTES) {
      await this.readFromTail(key, stat.size)
      return
    }
    if (stat.size === this.offset) return

    const chunk = await this.readRange(this.offset, stat.size - this.offset)
    if (this.stopped) return
    this.offset += chunk.length
    const { lines, pending } = splitBufferLines(this.pending, chunk)
    this.pending = pending
    const added = this.toLines(lines)
    if (added.length === 0) return
    this.lines = tailLines([...this.lines, ...added], this.maxLines)
    this.options.onEvent({ epoch: this.epoch, lines: added })
  }

  private async readFromTail(key: string, size: number): Promise<void> {
    const length = Math.min(size, INITIAL_BYTES)
    const start = size - length
    const chunk = await this.readRange(start, length)
    if (this.stopped) return
    let data: Buffer = chunk
    if (start > 0) {
      // we begin mid-file: drop the first (probably partial) line
      const nl = data.indexOf(0x0a)
      data = nl === -1 ? Buffer.alloc(0) : data.subarray(nl + 1)
    }
    const { lines, pending } = splitBufferLines(Buffer.alloc(0), data)
    this.fileKey = key
    this.offset = start + chunk.length
    this.pending = pending
    this.epoch += 1
    this.lines = tailLines(this.toLines(lines), this.maxLines)
    this.options.onEvent({ epoch: this.epoch, lines: [...this.lines] })
  }

  /** The file disappeared: tell the UI to clear what it shows. */
  private detach(): void {
    this.fileKey = null
    this.offset = 0
    this.pending = Buffer.alloc(0)
    this.lines = []
    this.epoch += 1
    this.options.onEvent({ epoch: this.epoch, lines: [] })
  }

  private toLines(raw: string[]): GameLogLine[] {
    const out: GameLogLine[] = []
    for (const r of raw) {
      const text = sanitizeGameLogLine(r)
      if (text !== null) out.push({ id: this.nextId++, text })
    }
    return out
  }

  private async readRange(position: number, length: number): Promise<Buffer> {
    const handle = await fs.open(this.options.path, 'r')
    try {
      const buf = Buffer.alloc(length)
      const { bytesRead } = await handle.read(buf, 0, length, position)
      return buf.subarray(0, bytesRead)
    } finally {
      await handle.close()
    }
  }
}
