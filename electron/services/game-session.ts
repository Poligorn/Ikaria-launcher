import {
  type GameLogEvent,
  type GameLogSnapshot,
} from '../../shared/game-log'
import { GameLogTailer } from './game-log-tail'

/**
 * Tracks whether the game process is alive and, while it is, tails its `logs/latest.log`.
 * No Electron imports: the orchestrator passes the process and the log path, main forwards
 * the events to the renderer.
 */

/** The part of ChildProcess we need (keeps tests free of real processes). */
export interface GameProcessLike {
  exitCode: number | null
  signalCode: NodeJS.Signals | string | null
  once(event: 'exit' | 'error', listener: () => void): unknown
}

export type GameEvent =
  | { kind: 'state'; running: boolean }
  | { kind: 'log'; event: GameLogEvent }

type Listener = (event: GameEvent) => void

/** The log file is created a moment after launch; accept files touched slightly before. */
const CLOCK_SLACK_MS = 2_000

let running = false
let currentProc: GameProcessLike | null = null
let tailer: GameLogTailer | null = null
let logPath: string | null = null
let startedAt = 0
let pollMs: number | undefined
const listeners = new Set<Listener>()

function emit(event: GameEvent): void {
  for (const l of listeners) {
    try {
      l(event)
    } catch {
      /* a broken listener must not break the game session */
    }
  }
}

export function onGameEvent(listener: Listener): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function isGameRunning(): boolean {
  return running
}

function startTail(): void {
  stopTail()
  if (!logPath) return
  tailer = new GameLogTailer({
    path: logPath,
    notBefore: startedAt - CLOCK_SLACK_MS,
    pollMs,
    onEvent: (event) => emit({ kind: 'log', event }),
  })
  tailer.start()
}

function stopTail(): void {
  tailer?.stop()
  tailer = null
}

/** Register a freshly launched game process. Its exit flips the state back automatically. */
export function beginGameSession(
  proc: GameProcessLike,
  options: { logPath: string; startedAt?: number; pollMs?: number },
): void {
  currentProc = proc
  logPath = options.logPath
  startedAt = options.startedAt ?? Date.now()
  pollMs = options.pollMs
  const wasRunning = running
  running = true
  if (!wasRunning) emit({ kind: 'state', running: true })
  startTail()

  const end = () => {
    if (currentProc !== proc) return // a newer launch replaced this process
    endGameSession()
  }
  proc.once('exit', end)
  proc.once('error', end)
  // The process may already be gone before the listeners were attached.
  if (proc.exitCode !== null || proc.signalCode !== null) end()
}

export function endGameSession(): void {
  currentProc = null
  stopTail()
  if (!running) return
  running = false
  emit({ kind: 'state', running: false })
}

/** Main window closed: nobody is looking, so release the timer. The game keeps running. */
export function pauseGameLogTail(): void {
  stopTail()
}

/** Window opened again while the game runs: re-attach (the UI gets a fresh snapshot). */
export function resumeGameLogTail(): void {
  if (running && !tailer) startTail()
}

export function getGameLog(): GameLogSnapshot {
  const snap = tailer?.snapshot() ?? { epoch: 0, lines: [] }
  return { running, ...snap }
}
