import { describe, expect, it } from 'vitest'
import {
  EMPTY_GAME_LOG,
  GAME_LOG_MAX_LINE_CHARS,
  GAME_LOG_TAIL_LINES,
  mergeGameLog,
  sanitizeGameLogLine,
  tailLines,
  toGameLogView,
  type GameLogLine,
} from '../shared/game-log'

const L = (id: number, text = `line ${id}`): GameLogLine => ({ id, text })
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => L(from + i))

describe('sanitizeGameLogLine', () => {
  it('drops blank lines and strips CR', () => {
    expect(sanitizeGameLogLine('   ')).toBeNull()
    expect(sanitizeGameLogLine('')).toBeNull()
    expect(sanitizeGameLogLine('hello\r')).toBe('hello')
  })
  it('redacts secrets that may appear in game output', () => {
    const out = sanitizeGameLogLine('Launching with --accessToken=abcdef1234567890abcdef1234567890')!
    expect(out).not.toContain('abcdef1234567890abcdef1234567890')
    expect(out).toContain('REDACTED')
  })
  it('caps very long lines', () => {
    const out = sanitizeGameLogLine('x'.repeat(GAME_LOG_MAX_LINE_CHARS + 500))!
    expect(out.length).toBe(GAME_LOG_MAX_LINE_CHARS + 1)
    expect(out.endsWith('…')).toBe(true)
  })
})

describe('tailLines', () => {
  it('keeps the last N lines', () => {
    expect(tailLines([1, 2, 3, 4], 2)).toEqual([3, 4])
    expect(tailLines([1, 2], 5)).toEqual([1, 2])
    expect(tailLines(range(1, 1000))).toHaveLength(GAME_LOG_TAIL_LINES)
  })
})

describe('mergeGameLog', () => {
  it('a newer epoch replaces the content (rotation / first attach)', () => {
    const a = mergeGameLog(EMPTY_GAME_LOG, { epoch: 1, lines: range(1, 3) })
    const b = mergeGameLog(a, { epoch: 2, lines: [L(10)] })
    expect(b).toEqual({ epoch: 2, lines: [L(10)] })
  })
  it('a newer empty epoch clears the panel (log file removed)', () => {
    const a = mergeGameLog(EMPTY_GAME_LOG, { epoch: 1, lines: range(1, 3) })
    expect(mergeGameLog(a, { epoch: 2, lines: [] }).lines).toEqual([])
  })
  it('same epoch appends and de-duplicates overlapping snapshot + events by id', () => {
    let s = mergeGameLog(EMPTY_GAME_LOG, { epoch: 1, lines: range(1, 3) })
    s = mergeGameLog(s, { epoch: 1, lines: range(4, 5) })
    s = mergeGameLog(s, { epoch: 1, lines: range(2, 5) }) // late snapshot
    expect(s.lines.map((l) => l.id)).toEqual([1, 2, 3, 4, 5])
  })
  it('keeps order when the snapshot arrives after newer events', () => {
    let s = mergeGameLog(EMPTY_GAME_LOG, { epoch: 1, lines: range(5, 6) })
    s = mergeGameLog(s, { epoch: 1, lines: range(1, 6) })
    expect(s.lines.map((l) => l.id)).toEqual([1, 2, 3, 4, 5, 6])
  })
  it('ignores a stale snapshot of an older epoch', () => {
    const s = mergeGameLog(EMPTY_GAME_LOG, { epoch: 3, lines: [L(30)] })
    expect(mergeGameLog(s, { epoch: 2, lines: range(1, 5) })).toBe(s)
  })
  it('bounds memory to the tail size', () => {
    const s = mergeGameLog(EMPTY_GAME_LOG, { epoch: 1, lines: range(1, 300) })
    const t = mergeGameLog(s, { epoch: 1, lines: range(301, 700) })
    expect(t.lines).toHaveLength(GAME_LOG_TAIL_LINES)
    expect(t.lines.at(-1)!.id).toBe(700)
  })
})

describe('toGameLogView', () => {
  it('parses NeoForge/Log4j lines (time, level, message)', () => {
    const [a, b, c, d] = toGameLogView([
      L(1, '[12Dec2026 03:10:11.123] [main/INFO] [net.neoforged.fml.loading/]: Loading mods'),
      L(2, '[03:10:12] [Render thread/WARN]: Something odd'),
      L(3, '[12Dec2026 03:10:13.001] [main/ERROR] [x/]: Crash!'),
      L(4, '[12Dec2026 03:10:13.002] [main/DEBUG]: details'),
    ])
    expect(a).toEqual({ id: 1, time: '03:10:11', level: 'info', text: 'Loading mods' })
    expect(b).toMatchObject({ time: '03:10:12', level: 'warn', text: 'Something odd' })
    expect(c.level).toBe('error')
    expect(d.level).toBe('debug')
  })
  it('stack-trace lines inherit the level of the error above', () => {
    const v = toGameLogView([
      L(1, '[03:10:13] [main/ERROR]: Exception in thread'),
      L(2, 'java.lang.IllegalStateException: boom'),
      L(3, '\tat net.minecraft.Foo.bar(Foo.java:10)'),
      L(4, 'Caused by: java.io.IOException'),
      L(5, '... 12 more'),
    ])
    expect(v.map((x) => x.level)).toEqual(['error', 'info', 'error', 'error', 'error'])
    expect(v[2].time).toBe('')
  })
  it('unparsable lines are shown as plain info', () => {
    expect(toGameLogView([L(1, 'just text')])).toEqual([{ id: 1, time: '', level: 'info', text: 'just text' }])
  })
})
