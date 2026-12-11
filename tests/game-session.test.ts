import { EventEmitter } from 'node:events'
import { appendFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  beginGameSession,
  endGameSession,
  getGameLog,
  isGameRunning,
  onGameEvent,
  pauseGameLogTail,
  resumeGameLogTail,
  type GameEvent,
  type GameProcessLike,
} from '../electron/services/game-session'
import { EMPTY_GAME_LOG, mergeGameLog, toGameLogView } from '../shared/game-log'

class FakeProc extends EventEmitter implements GameProcessLike {
  exitCode: number | null = null
  signalCode: string | null = null
  exit(code = 0) {
    this.exitCode = code
    this.emit('exit', code)
  }
}

let dir: string
let logPath: string
let events: GameEvent[]
let off: () => void

const until = async (cond: () => boolean, ms = 2000) => {
  const t0 = Date.now()
  while (!cond()) {
    if (Date.now() - t0 > ms) throw new Error('timeout')
    await new Promise((r) => setTimeout(r, 10))
  }
}
const stateEvents = () => events.filter((e) => e.kind === 'state').map((e) => (e as { running: boolean }).running)

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'game-session-'))
  logPath = join(dir, 'logs', 'latest.log')
  events = []
  off = onGameEvent((e) => events.push(e))
})
afterEach(() => {
  endGameSession()
  off()
  rmSync(dir, { recursive: true, force: true })
})

describe('game session / log source switching', () => {
  it('is not running by default, with an empty log', () => {
    expect(isGameRunning()).toBe(false)
    expect(getGameLog()).toMatchObject({ running: false, lines: [] })
  })

  it('switches to the game on start, streams latest.log, and switches back on exit', async () => {
    const proc = new FakeProc()
    beginGameSession(proc, { logPath, pollMs: 10 })
    expect(isGameRunning()).toBe(true)
    expect(stateEvents()).toEqual([true])

    // latest.log does not exist yet at launch: no crash, no events
    await new Promise((r) => setTimeout(r, 40))
    expect(events.filter((e) => e.kind === 'log')).toEqual([])

    const { mkdirSync } = await import('node:fs')
    mkdirSync(join(dir, 'logs'))
    writeFileSync(logPath, '[03:00:01] [main/INFO]: Starting\n')
    await until(() => getGameLog().lines.length === 1)
    appendFileSync(logPath, '[03:00:02] [main/WARN]: Careful\n')
    await until(() => getGameLog().lines.length === 2)

    // what the UI reconstructs from the events
    let ui = EMPTY_GAME_LOG
    for (const e of events) if (e.kind === 'log') ui = mergeGameLog(ui, e.event)
    expect(toGameLogView(ui.lines).map((l) => `${l.level}:${l.text}`)).toEqual(['info:Starting', 'warn:Careful'])
    expect(getGameLog()).toMatchObject({ running: true })

    proc.exit(0)
    expect(isGameRunning()).toBe(false)
    expect(stateEvents()).toEqual([true, false])
    // timer released: appending does not produce further events
    const count = events.length
    appendFileSync(logPath, '[03:00:03] [main/INFO]: after exit\n')
    await new Promise((r) => setTimeout(r, 60))
    expect(events).toHaveLength(count)
    expect(getGameLog().lines).toEqual([])
  })

  it('a process that already exited does not leave the panel stuck on the game log', () => {
    const proc = new FakeProc()
    proc.exitCode = 1
    beginGameSession(proc, { logPath, pollMs: 10 })
    expect(isGameRunning()).toBe(false)
    expect(stateEvents()).toEqual([true, false])
  })

  it('a crashed spawn (error event) also ends the session', () => {
    const proc = new FakeProc()
    beginGameSession(proc, { logPath, pollMs: 10 })
    proc.emit('error')
    expect(isGameRunning()).toBe(false)
  })

  it("the old process's exit does not end a newer launch", () => {
    const a = new FakeProc()
    const b = new FakeProc()
    beginGameSession(a, { logPath, pollMs: 10 })
    beginGameSession(b, { logPath, pollMs: 10 })
    a.exit()
    expect(isGameRunning()).toBe(true)
    b.exit()
    expect(isGameRunning()).toBe(false)
    expect(stateEvents()).toEqual([true, false]) // no duplicate "true"
  })

  it('pause releases the poller while the game runs; resume re-attaches and re-sends the log', async () => {
    const { mkdirSync } = await import('node:fs')
    mkdirSync(join(dir, 'logs'))
    writeFileSync(logPath, 'first\n')
    const proc = new FakeProc()
    beginGameSession(proc, { logPath, pollMs: 10, startedAt: Date.now() - 1000 })
    await until(() => getGameLog().lines.length === 1)

    pauseGameLogTail() // window closed
    const count = events.length
    appendFileSync(logPath, 'while closed\n')
    await new Promise((r) => setTimeout(r, 60))
    expect(events).toHaveLength(count)
    expect(isGameRunning()).toBe(true)

    resumeGameLogTail() // window reopened
    await until(() => getGameLog().lines.length === 2)
    expect(getGameLog().lines.map((l) => l.text)).toEqual(['first', 'while closed'])
    proc.exit()
  })

  it('resume without a running game does nothing', () => {
    resumeGameLogTail()
    expect(isGameRunning()).toBe(false)
    expect(getGameLog().lines).toEqual([])
  })
})
