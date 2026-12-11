/**
 * Local time-of-day sky phases for the launcher backdrop.
 *
 * Thresholds (local clock hour, inclusive start / exclusive end of next):
 * - dawn:   05:00–07:00  (hours 5, 6)
 * - day:    07:00–17:00  (hours 7..16)
 * - sunset: 17:00–19:00  (hours 17, 18)
 * - dusk:   19:00–21:00  (hours 19, 20)
 * - night:  21:00–05:00  (hours 21..23, 0..4)
 */

export type SkyPhase = 'dawn' | 'day' | 'sunset' | 'dusk' | 'night'

export const SKY_PHASES: readonly SkyPhase[] = [
  'dawn',
  'day',
  'sunset',
  'dusk',
  'night',
] as const

export function getSkyPhaseForHour(hour: number): SkyPhase {
  const h = ((Math.floor(hour) % 24) + 24) % 24
  if (h >= 5 && h < 7) return 'dawn'
  if (h >= 7 && h < 17) return 'day'
  if (h >= 17 && h < 19) return 'sunset'
  if (h >= 19 && h < 21) return 'dusk'
  return 'night'
}

export function getSkyPhase(date: Date = new Date()): SkyPhase {
  return getSkyPhaseForHour(date.getHours())
}
