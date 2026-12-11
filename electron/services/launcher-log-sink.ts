import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import {
  LAUNCHER_LOG_BUFFER_SIZE,
  LAUNCHER_LOG_LATEST,
  LAUNCHER_LOG_MAX_ARCHIVES,
  LAUNCHER_LOG_MAX_BYTES,
  archiveLogName,
  archivesToDelete,
  buildLogEntry,
  type LauncherLogEntry,
  type LogLevel,
} from '../../shared/launcher-log'

export type LauncherLogListener = (entry: LauncherLogEntry) => void

export class LauncherLogSink {
  private initialized = false
  private nextId = 1
  private readonly buffer: LauncherLogEntry[] = []
  private readonly listeners = new Set<LauncherLogListener>()

  constructor(
    private readonly resolveDir: () => string,
    private readonly maxBytes: number = LAUNCHER_LOG_MAX_BYTES,
    private readonly maxArchives: number = LAUNCHER_LOG_MAX_ARCHIVES,
    private readonly bufferSize: number = LAUNCHER_LOG_BUFFER_SIZE,
  ) {}

  private ensureDir(): string {
    const dir = this.resolveDir()
    mkdirSync(dir, { recursive: true })
    return dir
  }

  latestPath(): string {
    return join(this.ensureDir(), LAUNCHER_LOG_LATEST)
  }

  private pruneArchives(dir: string): void {
    const names = readdirSync(dir)
    for (const name of archivesToDelete(names, this.maxArchives)) {
      try {
        unlinkSync(join(dir, name))
      } catch {
        /* ignore */
      }
    }
  }

  /** Move current latest → dated archive when it has content; prune old archives. */
  rotate(): void {
    const dir = this.ensureDir()
    const latest = this.latestPath()
    if (!existsSync(latest)) {
      writeFileSync(latest, '', 'utf8')
      return
    }
    let size = 0
    try {
      size = statSync(latest).size
    } catch {
      return
    }
    if (size === 0) return

    let archive = archiveLogName()
    let dest = join(dir, archive)
    let n = 0
    while (existsSync(dest) && n < 20) {
      n += 1
      archive = archive.replace(/\.log$/, `-${n}.log`)
      dest = join(dir, archive)
    }
    try {
      renameSync(latest, dest)
    } catch {
      /* continue and truncate */
    }
    writeFileSync(latest, '', 'utf8')
    this.pruneArchives(dir)
  }

  private maybeRotateBySize(): void {
    const latest = this.latestPath()
    if (!existsSync(latest)) return
    try {
      if (statSync(latest).size >= this.maxBytes) {
        this.rotate()
      }
    } catch {
      /* ignore */
    }
  }

  /** Call once at app ready: rotate previous session log, open fresh latest. */
  init(): void {
    if (this.initialized) return
    const latest = this.latestPath()
    if (existsSync(latest)) {
      try {
        if (statSync(latest).size > 0) this.rotate()
      } catch {
        /* ignore */
      }
    } else {
      writeFileSync(latest, '', 'utf8')
    }
    this.initialized = true
  }

  subscribe(listener: LauncherLogListener): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  getRecent(): LauncherLogEntry[] {
    return [...this.buffer]
  }

  write(level: LogLevel, message: string, meta?: Record<string, unknown>): LauncherLogEntry {
    if (!this.initialized) this.init()
    this.maybeRotateBySize()
    const entry = buildLogEntry(this.nextId++, level, message, meta)
    try {
      appendFileSync(this.latestPath(), `${entry.line}\n`, 'utf8')
    } catch {
      /* never throw from logging */
    }
    this.buffer.push(entry)
    while (this.buffer.length > this.bufferSize) this.buffer.shift()
    for (const listener of this.listeners) {
      try {
        listener(entry)
      } catch {
        /* ignore listener errors */
      }
    }
    return entry
  }

  debug(message: string, meta?: Record<string, unknown>): LauncherLogEntry {
    return this.write('debug', message, meta)
  }

  info(message: string, meta?: Record<string, unknown>): LauncherLogEntry {
    return this.write('info', message, meta)
  }

  warn(message: string, meta?: Record<string, unknown>): LauncherLogEntry {
    return this.write('warn', message, meta)
  }

  error(message: string, meta?: Record<string, unknown>): LauncherLogEntry {
    return this.write('error', message, meta)
  }
}

export function createTestLauncherLogSink(
  dir: string,
  opts?: { maxBytes?: number; maxArchives?: number },
): LauncherLogSink {
  return new LauncherLogSink(
    () => dir,
    opts?.maxBytes ?? LAUNCHER_LOG_MAX_BYTES,
    opts?.maxArchives ?? LAUNCHER_LOG_MAX_ARCHIVES,
  )
}
