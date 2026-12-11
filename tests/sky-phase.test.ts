import { describe, expect, it } from 'vitest'
import { getSkyPhase, getSkyPhaseForHour, type SkyPhase } from '../shared/sky-phase'

describe('getSkyPhaseForHour', () => {
  const cases: Array<[number, SkyPhase]> = [
    [0, 'night'],
    [4, 'night'],
    [5, 'dawn'],
    [6, 'dawn'],
    [7, 'day'],
    [12, 'day'],
    [16, 'day'],
    [17, 'sunset'],
    [18, 'sunset'],
    [19, 'dusk'],
    [20, 'dusk'],
    [21, 'night'],
    [23, 'night'],
  ]

  it.each(cases)('hour %i → %s', (hour, phase) => {
    expect(getSkyPhaseForHour(hour)).toBe(phase)
  })

  it('normalizes out-of-range hours', () => {
    expect(getSkyPhaseForHour(24)).toBe('night') // 0
    expect(getSkyPhaseForHour(25)).toBe('night') // 1
    expect(getSkyPhaseForHour(-1)).toBe('night') // 23
  })
})

describe('getSkyPhase', () => {
  it('reads local hours from Date', () => {
    const d = new Date(2026, 5, 15, 18, 30, 0)
    expect(getSkyPhase(d)).toBe('sunset')
    expect(getSkyPhase(new Date(2026, 5, 15, 6, 0, 0))).toBe('dawn')
    expect(getSkyPhase(new Date(2026, 5, 15, 10, 0, 0))).toBe('day')
    expect(getSkyPhase(new Date(2026, 5, 15, 20, 0, 0))).toBe('dusk')
    expect(getSkyPhase(new Date(2026, 5, 15, 2, 0, 0))).toBe('night')
  })
})
