import { describe, expect, it } from 'vitest'
import {
  LOG_PANEL_MAX_HEIGHT,
  LOG_PANEL_MIN_HEIGHT,
  clampLogPanelHeight,
  logPanelMaxHeight,
  parseStoredLogPanelHeight,
} from '../shared/log-panel-height'

describe('log panel height', () => {
  it('clamps to min and max', () => {
    expect(clampLogPanelHeight(10, 900)).toBe(LOG_PANEL_MIN_HEIGHT)
    expect(clampLogPanelHeight(5000, 2000)).toBe(LOG_PANEL_MAX_HEIGHT)
    expect(clampLogPanelHeight(240.4, 900)).toBe(240)
  })
  it('limits to 55% of a short window but never below the minimum', () => {
    expect(logPanelMaxHeight(720)).toBe(396)
    expect(clampLogPanelHeight(500, 720)).toBe(396)
    expect(logPanelMaxHeight(100)).toBe(LOG_PANEL_MIN_HEIGHT)
  })
  it('handles NaN', () => {
    expect(clampLogPanelHeight(Number.NaN, 900)).toBe(LOG_PANEL_MIN_HEIGHT)
  })
  it('parses stored values safely', () => {
    expect(parseStoredLogPanelHeight('240')).toBe(240)
    expect(parseStoredLogPanelHeight(null)).toBeNull()
    expect(parseStoredLogPanelHeight('')).toBeNull()
    expect(parseStoredLogPanelHeight('abc')).toBeNull()
    expect(parseStoredLogPanelHeight('-5')).toBeNull()
  })
})
