import { describe, expect, it } from 'vitest'
import { DEV_CHANNEL_WARNING, channelChangeAction, normalizeSettings } from '../shared/settings'
import { DEFAULT_SETTINGS } from '../shared/types'

describe('build channel change', () => {
  it('asks for confirmation every time dev is selected', () => {
    expect(channelChangeAction('stable', 'dev')).toBe('confirm')
    // still 'confirm' on a later switch: there is no "don't show again"
    expect(channelChangeAction('stable', 'dev')).toBe('confirm')
  })
  it('switches to stable immediately, no warning', () => {
    expect(channelChangeAction('dev', 'stable')).toBe('apply')
  })
  it('does nothing when the channel is unchanged', () => {
    expect(channelChangeAction('dev', 'dev')).toBe('noop')
    expect(channelChangeAction('stable', 'stable')).toBe('noop')
  })
  it('uses the agreed warning text', () => {
    expect(DEV_CHANNEL_WARNING).toBe(
      'Это тестовая серия сборок, она не совместима с сервером. С этой сборкой вы не сможете зайти на сервер Икария. Продолжить?',
    )
  })
})

describe('normalizeSettings', () => {
  it('keeps both valid channels', () => {
    expect(normalizeSettings({ packChannel: 'dev' }).packChannel).toBe('dev')
    expect(normalizeSettings({ packChannel: 'stable' }).packChannel).toBe('stable')
  })
  it('repairs an invalid stored channel and fills defaults', () => {
    const s = normalizeSettings({ packChannel: 'beta' as never })
    expect(s.packChannel).toBe(DEFAULT_SETTINGS.packChannel)
    expect(s.memoryGb).toBe(DEFAULT_SETTINGS.memoryGb)
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS)
  })
})

describe('lowEndMode setting', () => {
  it('is off by default', () => {
    expect(DEFAULT_SETTINGS.lowEndMode).toBe(false)
    expect(normalizeSettings(null).lowEndMode).toBe(false)
    expect(normalizeSettings({ nickname: 'x' }).lowEndMode).toBe(false)
  })
  it('persists an enabled value', () => {
    expect(normalizeSettings({ lowEndMode: true }).lowEndMode).toBe(true)
  })
  it('repairs non-boolean stored values', () => {
    expect(normalizeSettings({ lowEndMode: 'yes' as unknown as boolean }).lowEndMode).toBe(false)
    expect(normalizeSettings({ lowEndMode: 1 as unknown as boolean }).lowEndMode).toBe(false)
  })
  it('round-trips through settings.json text', () => {
    const stored = JSON.stringify({ ...DEFAULT_SETTINGS, lowEndMode: true })
    expect(normalizeSettings(JSON.parse(stored)).lowEndMode).toBe(true)
  })
})
