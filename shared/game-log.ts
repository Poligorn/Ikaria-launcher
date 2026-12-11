import { redactSecrets, type LogLevel } from './launcher-log'

/**
 * Pure helpers for showing the game's `logs/latest.log` in the log panel.
 * File access (polling, rotation handling) lives in electron/services/game-log-tail.ts.
 */

/** Game log location relative to the instance directory. */
export const GAME_LOG_RELATIVE_PATH = 'logs/latest.log'
/** Lines kept in memory / shown in the panel. */
export const GAME_LOG_TAIL_LINES = 400
/** Longest line passed to the UI (stack traces / JSON dumps can be huge). */
export const GAME_LOG_MAX_LINE_CHARS = 2000

export interface GameLogLine {
  /** Monotonic across the whole session, so the UI can de-duplicate. */
  id: number
  text: string
}

/**
 * Batch of lines from the tailer. `epoch` is bumped whenever the file is (re)attached or
 * recreated (log rotation at game start, truncation): a newer epoch replaces what the UI has.
 */
export interface GameLogEvent {
  epoch: number
  lines: GameLogLine[]
}

export interface GameLogSnapshot {
  running: boolean
  epoch: number
  lines: GameLogLine[]
}

export interface GameLogViewState {
  epoch: number
  lines: GameLogLine[]
}

export const EMPTY_GAME_LOG: GameLogViewState = { epoch: 0, lines: [] }

/** Strip CR, redact tokens, cap the length. Returns null for blank lines. */
export function sanitizeGameLogLine(raw: string): string | null {
  let text = raw.replace(/\r$/, '').replace(/\u0000/g, '')
  if (text.trim() === '') return null
  text = redactSecrets(text)
  if (text.length > GAME_LOG_MAX_LINE_CHARS) text = `${text.slice(0, GAME_LOG_MAX_LINE_CHARS)}…`
  return text
}

export function tailLines<T>(lines: T[], max: number = GAME_LOG_TAIL_LINES): T[] {
  return lines.length > max ? lines.slice(lines.length - max) : lines
}

/**
 * Apply an event to the UI state:
 * - older epoch  → ignored (a late snapshot of a file that has since been rotated);
 * - newer epoch  → replaces everything (new/rotated file);
 * - same epoch   → merged by id (events and the initial snapshot may overlap).
 */
export function mergeGameLog(state: GameLogViewState, ev: GameLogEvent): GameLogViewState {
  if (ev.epoch < state.epoch) return state
  if (ev.epoch > state.epoch) return { epoch: ev.epoch, lines: tailLines(ev.lines) }
  if (ev.lines.length === 0) return state
  const known = new Set(state.lines.map((l) => l.id))
  const added = ev.lines.filter((l) => !known.has(l.id))
  if (added.length === 0) return state
  const merged = [...state.lines, ...added].sort((a, b) => a.id - b.id)
  return { epoch: state.epoch, lines: tailLines(merged) }
}

export interface GameLogViewLine {
  id: number
  time: string
  level: LogLevel
  text: string
}

// [12Dec2026 03:10:11.123] [main/INFO] [logger/]: message   |   [03:10:11] [main/WARN]: message
const LOG4J_LINE = /^\[([^\]]*)\]\s*\[[^\]/]*\/(TRACE|DEBUG|INFO|WARN|ERROR|FATAL)\]\s*(.*)$/
const LOGGER_PREFIX = /^(\[[^\]]*\])?\s*:\s?/
const CONTINUATION = /^(\s|Caused by:|Suppressed:|\.\.\. \d+ more)/

function mapLevel(level: string): LogLevel {
  switch (level) {
    case 'WARN':
      return 'warn'
    case 'ERROR':
    case 'FATAL':
      return 'error'
    case 'TRACE':
    case 'DEBUG':
      return 'debug'
    default:
      return 'info'
  }
}

/** Parse Log4j-style lines; stack-trace lines inherit the level of the line above. */
export function toGameLogView(lines: GameLogLine[]): GameLogViewLine[] {
  const out: GameLogViewLine[] = []
  let lastLevel: LogLevel = 'info'
  for (const { id, text } of lines) {
    const m = LOG4J_LINE.exec(text)
    if (m) {
      lastLevel = mapLevel(m[2])
      const time = /\d{2}:\d{2}:\d{2}/.exec(m[1])?.[0] ?? ''
      // drop the "[logger/]:" prefix (long class names); the full line stays in latest.log
      out.push({ id, time, level: lastLevel, text: m[3].replace(LOGGER_PREFIX, '') })
    } else {
      out.push({ id, time: '', level: CONTINUATION.test(text) ? lastLevel : 'info', text })
    }
  }
  return out
}
