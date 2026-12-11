import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { freeSpaceBytes } from '../electron/services/disk-space'
import {
  INSTALL_RECOMMENDED_FREE_BYTES,
  INSTALL_SIZE_ESTIMATE_BYTES,
  INSTALL_SIZE_ESTIMATE_LABEL,
  formatBytesRu,
  freeSpaceLevel,
  playButtonHelper,
  playButtonLabel,
  playButtonState,
} from '../shared/play-button'

describe('playButtonState', () => {
  it('«Скачать» when nothing is installed in the selected folder', () => {
    expect(playButtonState(undefined, null)).toBe('download')
    expect(playButtonState(null, undefined)).toBe('download')
    expect(playButtonState('', { latest: '0.6.3', available: true })).toBe('download')
    // the update check reports "available" with no installed version: still a first install
    expect(playButtonState(undefined, { installed: undefined, latest: '0.6.3', available: true })).toBe('download')
  })
  it('«Скачать и обновить» when installed and the remote version differs', () => {
    expect(playButtonState('0.6.2', { installed: '0.6.2', latest: '0.6.3', available: true })).toBe('update')
  })
  it('«Играть» when installed and up to date, or the check is unavailable (offline)', () => {
    expect(playButtonState('0.6.3', { installed: '0.6.3', latest: '0.6.3', available: false })).toBe('play')
    expect(playButtonState('0.6.3', null)).toBe('play')
  })
  it('switching settings to an empty folder brings «Скачать» back', () => {
    // App refreshes state after the folder change: installed.json is read from the new folder
    const before = playButtonState('0.6.3', { installed: '0.6.3', latest: '0.6.3', available: false })
    const after = playButtonState(undefined, { installed: undefined, latest: '0.6.3', available: true })
    expect([before, after]).toEqual(['play', 'download'])
  })
})

describe('labels', () => {
  it('button texts for the three states and while busy', () => {
    expect(playButtonLabel('download')).toBe('Скачать')
    expect(playButtonLabel('update')).toBe('Скачать и обновить')
    expect(playButtonLabel('play')).toBe('Играть')
    expect(playButtonLabel('download', true)).toBe('Готовим…')
  })
  it('helper line under the button', () => {
    expect(playButtonHelper('download')).toBe('Выберите папку и установите сборку')
    expect(playButtonHelper('update', { installed: '0.6.2', latest: '0.6.3', available: true })).toBe(
      'Доступно обновление сборки: 0.6.2 → 0.6.3',
    )
    expect(playButtonHelper('play')).toBe('Сборка готова, сразу зайдём на сервер')
  })
})

describe('size / free space helpers', () => {
  it('formats bytes the Russian way', () => {
    expect(formatBytesRu(1.8 * 1024 ** 3)).toBe('1,8 ГБ')
    expect(formatBytesRu(250 * 1024 ** 3)).toBe('250 ГБ')
    expect(formatBytesRu(850 * 1024 ** 2)).toBe('850 МБ')
    expect(formatBytesRu(2048)).toBe('2 КБ')
    expect(formatBytesRu(-1)).toBe('—')
    expect(formatBytesRu(Number.NaN)).toBe('—')
  })
  it('estimate matches the measured install (~1.8 GB) and the label says ~2 ГБ', () => {
    expect(INSTALL_SIZE_ESTIMATE_BYTES).toBeGreaterThan(1.5 * 1024 ** 3)
    expect(INSTALL_SIZE_ESTIMATE_BYTES).toBeLessThan(INSTALL_RECOMMENDED_FREE_BYTES)
    expect(INSTALL_SIZE_ESTIMATE_LABEL).toContain('~2 ГБ')
  })
  it('classifies free space', () => {
    expect(freeSpaceLevel(null)).toBe('unknown')
    expect(freeSpaceLevel(1024 ** 3)).toBe('low')
    expect(freeSpaceLevel(50 * 1024 ** 3)).toBe('ok')
  })
  it('freeSpaceBytes works for a folder that does not exist yet (walks up to a parent)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'free-'))
    try {
      const existing = freeSpaceBytes(dir)
      const missing = freeSpaceBytes(join(dir, 'not', 'created', 'yet'))
      expect(existing).toBeGreaterThan(0)
      expect(missing).toBeGreaterThan(0)
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
