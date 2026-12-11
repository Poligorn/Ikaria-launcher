import { mkdtempSync, readFileSync, readdirSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  LAUNCHER_LOG_LATEST,
  archivesToDelete,
  buildLogEntry,
  formatLogLine,
  redactSecrets,
  sanitizeMeta,
} from '../shared/launcher-log'
import { createTestLauncherLogSink } from '../electron/services/launcher-log-sink'

describe('secret redaction', () => {
  it('redacts password and token fields in free text', () => {
    const raw =
      'login password=supersecret123 accessToken=abcdefghijklmnopqrstuvwxyz012345 refresh_token="tokentokentoken"'
    const out = redactSecrets(raw)
    expect(out).not.toContain('supersecret123')
    expect(out).not.toContain('abcdefghijklmnopqrstuvwxyz012345')
    expect(out).not.toContain('tokentokentoken')
    expect(out).toContain('***REDACTED***')
  })

  it('redacts Bearer headers and JWT-shaped tokens', () => {
    const jwt =
      'Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signaturepart'
    expect(redactSecrets(jwt)).not.toMatch(/eyJhbGci/)
    expect(redactSecrets(jwt)).toContain('***REDACTED***')
  })

  it('sanitizes meta keys that look like secrets', () => {
    const meta = sanitizeMeta({
      username: 'player',
      password: 'hunter2hunter2',
      nested: { accessToken: 'abcdefabcdefabcdefabcdefabcdef' },
      note: 'ok',
    })
    expect(meta.username).toBe('player')
    expect(meta.password).toBe('***REDACTED***')
    expect((meta.nested as { accessToken: string }).accessToken).toBe('***REDACTED***')
    expect(meta.note).toBe('ok')
  })

  it('formatLogLine never embeds raw secrets', () => {
    const line = formatLogLine('info', 'auth', {
      password: 'hunter2hunter2',
      accessToken: 'abcdefghijklmnopqrstuvwxyz012345',
    })
    expect(line).not.toContain('hunter2')
    expect(line).not.toContain('abcdefghijklmnopqrstuvwxyz012345')
    expect(line).toMatch(/\[INFO\]/)
  })

  it('buildLogEntry exposes sanitized message/meta', () => {
    const entry = buildLogEntry(1, 'error', 'failed password=leakleakleak', {
      refreshToken: 'rrrrefreshrrrrefreshrrr',
    })
    expect(entry.message).not.toContain('leakleakleak')
    expect(entry.meta?.refreshToken).toBe('***REDACTED***')
    expect(entry.line).toContain('[ERROR]')
  })
})

describe('archive pruning helpers', () => {
  it('keeps only the newest archives', () => {
    const names = [
      'launcher-latest.log',
      'game-1.log',
      'launcher-20260101-010101.log',
      'launcher-20260102-010101.log',
      'launcher-20260103-010101.log',
      'launcher-20260104-010101.log',
      'launcher-20260105-010101.log',
      'launcher-20260106-010101.log',
    ]
    expect(archivesToDelete(names, 3)).toEqual([
      'launcher-20260101-010101.log',
      'launcher-20260102-010101.log',
      'launcher-20260103-010101.log',
    ])
  })
})

describe('LauncherLogSink file writing + rotation', () => {
  it('writes sanitized lines to launcher-latest.log and buffers entries', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ikaria-log-'))
    const sink = createTestLauncherLogSink(dir)
    sink.init()
    const entry = sink.info('hello', { password: 'secretsecret' })
    const path = join(dir, LAUNCHER_LOG_LATEST)
    expect(existsSync(path)).toBe(true)
    const text = readFileSync(path, 'utf8')
    expect(text).toContain('[INFO] hello')
    expect(text).not.toContain('secretsecret')
    expect(sink.getRecent()).toHaveLength(1)
    expect(sink.getRecent()[0].id).toBe(entry.id)
  })

  it('rotates on init when previous latest is non-empty and prunes archives', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ikaria-log-rot-'))
    writeFileSync(join(dir, LAUNCHER_LOG_LATEST), 'old session\n', 'utf8')
    for (let i = 1; i <= 6; i++) {
      writeFileSync(join(dir, `launcher-2026010${i}-120000.log`), `archive ${i}\n`, 'utf8')
    }
    const sink = createTestLauncherLogSink(dir, { maxArchives: 3 })
    sink.init()
    const names = readdirSync(dir).filter((n) => n.startsWith('launcher-') && n.endsWith('.log'))
    expect(names).toContain(LAUNCHER_LOG_LATEST)
    const archives = names.filter((n) => n !== LAUNCHER_LOG_LATEST)
    expect(archives.length).toBeLessThanOrEqual(3)
    expect(readFileSync(join(dir, LAUNCHER_LOG_LATEST), 'utf8')).toBe('')
  })

  it('rotates when size threshold is exceeded', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ikaria-log-size-'))
    const sink = createTestLauncherLogSink(dir, { maxBytes: 80, maxArchives: 5 })
    sink.init()
    for (let i = 0; i < 20; i++) {
      sink.info(`line-${i}-abcdefghijklmnopqrstuvwxyz`)
    }
    const names = readdirSync(dir).filter((n) => n.startsWith('launcher-') && n.endsWith('.log'))
    expect(names.length).toBeGreaterThan(1)
    expect(names).toContain(LAUNCHER_LOG_LATEST)
  })

  it('notifies subscribers with the same sanitized entry', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ikaria-log-sub-'))
    const sink = createTestLauncherLogSink(dir)
    sink.init()
    const seen: string[] = []
    sink.subscribe((e) => seen.push(e.line))
    sink.warn('token accessToken=abcdefghijklmnopqrstuvwxyz012345')
    expect(seen).toHaveLength(1)
    expect(seen[0]).not.toContain('abcdefghijklmnopqrstuvwxyz012345')
    expect(seen[0]).toContain('***REDACTED***')
  })
})
