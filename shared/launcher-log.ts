/**
 * Pure helpers for launcher file logging (format + secret redaction).
 * Electron service writes to userData/logs/launcher-latest.log
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

export const LAUNCHER_LOG_LATEST = 'launcher-latest.log'
export const LAUNCHER_LOG_PREFIX = 'launcher-'
/** Rotate when latest exceeds this size (bytes). */
export const LAUNCHER_LOG_MAX_BYTES = 3 * 1024 * 1024
/** How many dated archives to keep (launcher-*.log, excluding latest). */
export const LAUNCHER_LOG_MAX_ARCHIVES = 5
/** Ring buffer size for UI / diagnostics. */
export const LAUNCHER_LOG_BUFFER_SIZE = 400

export interface LauncherLogEntry {
  id: number
  ts: string
  level: LogLevel
  message: string
  meta?: Record<string, unknown>
  /** Sanitized single-line text (no trailing newline). */
  line: string
}

const SECRET_KEY =
  /("?(?:password|passwd|pwd|access[_-]?token|refresh[_-]?token|client[_-]?token|id[_-]?token|session[_-]?token|auth(?:orization)?|api[_-]?key|secret|client[_-]?secret)"?\s*[:=]\s*)("?)([^"\s,;}]{4,})\2/gi

const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9\-._~+/]+=*/gi

/** JWT-shaped tokens */
const LONG_TOKEN = /\b([A-Za-z0-9_-]{24,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})\b/g
/** Very long hex (access tokens); leave shorter hashes alone. */
const HEX_TOKEN = /\b([a-f0-9]{64,})\b/gi

export function redactSecrets(input: string): string {
  let out = input
  out = out.replace(SECRET_KEY, '$1$2***REDACTED***$2')
  out = out.replace(BEARER, '$1 ***REDACTED***')
  out = out.replace(LONG_TOKEN, '***REDACTED***')
  out = out.replace(HEX_TOKEN, '***REDACTED***')
  return out
}

export function sanitizeMeta(meta: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(meta)) {
    if (/password|token|secret|authorization|passwd|refresh/i.test(k)) {
      out[k] = '***REDACTED***'
      continue
    }
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      out[k] = sanitizeMeta(v as Record<string, unknown>)
    } else if (typeof v === 'string') {
      out[k] = redactSecrets(v)
    } else {
      out[k] = v
    }
  }
  return out
}

export function formatLogLine(
  level: LogLevel,
  message: string,
  meta?: Record<string, unknown>,
  now: Date = new Date(),
): string {
  const ts = now.toISOString()
  const safeMsg = redactSecrets(String(message)).replace(/\r?\n/g, ' ')
  let line = `${ts} [${level.toUpperCase()}] ${safeMsg}`
  if (meta && Object.keys(meta).length > 0) {
    const safeMeta = redactSecrets(JSON.stringify(sanitizeMeta(meta)))
    line += ` ${safeMeta}`
  }
  return `${line}\n`
}

export function buildLogEntry(
  id: number,
  level: LogLevel,
  message: string,
  meta?: Record<string, unknown>,
  now: Date = new Date(),
): LauncherLogEntry {
  const ts = now.toISOString()
  const safeMsg = redactSecrets(String(message)).replace(/\r?\n/g, ' ')
  const safeMeta =
    meta && Object.keys(meta).length > 0 ? sanitizeMeta(meta) : undefined
  let line = `${ts} [${level.toUpperCase()}] ${safeMsg}`
  if (safeMeta) {
    line += ` ${redactSecrets(JSON.stringify(safeMeta))}`
  }
  return {
    id,
    ts,
    level,
    message: safeMsg,
    meta: safeMeta,
    line,
  }
}

export function archiveLogName(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0')
  const stamp = `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  return `${LAUNCHER_LOG_PREFIX}${stamp}.log`
}

/** Pick oldest archives to delete when over the keep limit. */
export function archivesToDelete(
  names: string[],
  maxKeep: number = LAUNCHER_LOG_MAX_ARCHIVES,
): string[] {
  const archives = names
    .filter((n) => n.startsWith(LAUNCHER_LOG_PREFIX) && n.endsWith('.log') && n !== LAUNCHER_LOG_LATEST)
    .sort()
  if (archives.length <= maxKeep) return []
  return archives.slice(0, archives.length - maxKeep)
}
