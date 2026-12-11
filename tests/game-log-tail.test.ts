import { appendFileSync, mkdtempSync, renameSync, rmSync, truncateSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { GameLogTailer, splitBufferLines } from '../electron/services/game-log-tail'
import { GAME_LOG_TAIL_LINES, type GameLogEvent } from '../shared/game-log'

let dir: string
let path: string
let events: GameLogEvent[]
let tailer: GameLogTailer

const texts = (e: GameLogEvent) => e.lines.map((l) => l.text)
const make = (opts: Partial<ConstructorParameters<typeof GameLogTailer>[0]> = {}) => {
  tailer = new GameLogTailer({ path, onEvent: (e) => events.push(e), ...opts })
  // drive manually: mark as started without the interval
  ;(tailer as unknown as { stopped: boolean }).stopped = false
  return tailer
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'game-log-'))
  path = join(dir, 'latest.log')
  events = []
})
afterEach(() => {
  tailer?.stop()
  rmSync(dir, { recursive: true, force: true })
})

describe('splitBufferLines', () => {
  it('returns complete lines and keeps the partial rest', () => {
    const r = splitBufferLines(Buffer.alloc(0), Buffer.from('a\nb\nc'))
    expect(r.lines).toEqual(['a', 'b'])
    expect(r.pending.toString()).toBe('c')
    const r2 = splitBufferLines(r.pending, Buffer.from('d\n'))
    expect(r2.lines).toEqual(['cd'])
    expect(r2.pending.length).toBe(0)
  })
  it('does not corrupt a UTF-8 character cut between reads', () => {
    const bytes = Buffer.from('привет\n')
    const r1 = splitBufferLines(Buffer.alloc(0), bytes.subarray(0, 3))
    const r2 = splitBufferLines(r1.pending, bytes.subarray(3))
    expect(r2.lines).toEqual(['привет'])
  })
})

describe('GameLogTailer', () => {
  it('does nothing while the file does not exist yet', async () => {
    make()
    await tailer.tick()
    await tailer.tick()
    expect(events).toEqual([])
    expect(tailer.snapshot().lines).toEqual([])
  })

  it('picks the file up once created and then streams appended lines', async () => {
    make()
    await tailer.tick()
    writeFileSync(path, 'one\ntwo\n')
    await tailer.tick()
    expect(events).toHaveLength(1)
    expect(texts(events[0])).toEqual(['one', 'two'])
    appendFileSync(path, 'three\n')
    await tailer.tick()
    expect(texts(events[1])).toEqual(['three'])
    expect(events[1].epoch).toBe(events[0].epoch)
    expect(events[1].lines[0].id).toBe(3)
    await tailer.tick() // nothing new
    expect(events).toHaveLength(2)
  })

  it('holds back a line until its newline arrives', async () => {
    make()
    writeFileSync(path, 'done\npart')
    await tailer.tick()
    expect(texts(events[0])).toEqual(['done'])
    appendFileSync(path, 'ial\n')
    await tailer.tick()
    expect(texts(events[1])).toEqual(['partial'])
  })

  it('keeps only a bounded tail of a big existing log', async () => {
    const all = Array.from({ length: 5000 }, (_, i) => `line ${i}`)
    writeFileSync(path, `${all.join('\n')}\n`)
    make()
    await tailer.tick()
    expect(events[0].lines).toHaveLength(GAME_LOG_TAIL_LINES)
    expect(events[0].lines.at(-1)!.text).toBe('line 4999')
    expect(events[0].lines[0].text).toBe(`line ${5000 - GAME_LOG_TAIL_LINES}`)
    expect(tailer.snapshot().lines).toHaveLength(GAME_LOG_TAIL_LINES)
  })

  it('handles rotation: a new file replaces the old one and bumps the epoch', async () => {
    make()
    writeFileSync(path, 'old 1\nold 2\n')
    await tailer.tick()
    renameSync(path, join(dir, '2026-12-12-1.log')) // the game archives the previous log...
    writeFileSync(path, 'new 1\n') // ...and creates a fresh latest.log
    await tailer.tick()
    const last = events.at(-1)!
    expect(last.epoch).toBeGreaterThan(events[0].epoch)
    expect(texts(last)).toEqual(['new 1'])
    appendFileSync(path, 'new 2\n')
    await tailer.tick()
    expect(texts(events.at(-1)!)).toEqual(['new 2'])
  })

  it('handles truncation of the same file', async () => {
    make()
    writeFileSync(path, 'aaaaaaaaaa\nbbbbbbbbbb\n')
    await tailer.tick()
    truncateSync(path, 0)
    writeFileSync(path, 'fresh\n')
    await tailer.tick()
    expect(texts(events.at(-1)!)).toEqual(['fresh'])
    expect(events.at(-1)!.epoch).toBe(events[0].epoch + 1)
  })

  it('clears the view when the file is deleted, and re-attaches when it is back', async () => {
    make()
    writeFileSync(path, 'x\n')
    await tailer.tick()
    rmSync(path)
    await tailer.tick()
    expect(events.at(-1)!.lines).toEqual([])
    expect(tailer.snapshot().lines).toEqual([])
    writeFileSync(path, 'y\n')
    await tailer.tick()
    expect(texts(events.at(-1)!)).toEqual(['y'])
  })

  it('ignores a stale log from the previous run (notBefore) until the game rewrites it', async () => {
    writeFileSync(path, 'previous run\n')
    const old = new Date(Date.now() - 60_000)
    utimesSync(path, old, old)
    make({ notBefore: Date.now() - 2000 })
    await tailer.tick()
    expect(events).toEqual([])
    renameSync(path, join(dir, 'prev.log'))
    writeFileSync(path, 'current run\n')
    await tailer.tick()
    expect(texts(events[0])).toEqual(['current run'])
  })

  it('skips blank lines and redacts secrets', async () => {
    make()
    writeFileSync(path, '\n   \nok\nauth password=hunter22222\n')
    await tailer.tick()
    expect(events[0].lines).toHaveLength(2)
    expect(events[0].lines[1].text).not.toContain('hunter22222')
  })

  it('stop() releases the timer and emits nothing afterwards', async () => {
    tailer = new GameLogTailer({ path, pollMs: 10, onEvent: (e) => events.push(e) })
    tailer.start()
    expect(tailer.isRunning).toBe(true)
    tailer.start() // idempotent
    tailer.stop()
    expect(tailer.isRunning).toBe(false)
    writeFileSync(path, 'late\n')
    await new Promise((r) => setTimeout(r, 60))
    expect(events).toEqual([])
    await tailer.tick()
    expect(events).toEqual([])
  })

  it('start() polls on its own', async () => {
    tailer = new GameLogTailer({ path, pollMs: 10, onEvent: (e) => events.push(e) })
    tailer.start()
    writeFileSync(path, 'live\n')
    await new Promise((r) => setTimeout(r, 120))
    appendFileSync(path, 'more\n')
    await new Promise((r) => setTimeout(r, 120))
    expect(events.flatMap(texts)).toEqual(['live', 'more'])
  })
})
