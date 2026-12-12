import { describe, expect, it } from 'vitest'
import {
  HAZE_K,
  SKY_KEYS,
  TRAFFIC_CONF,
  TRAFFIC_HAZE_K,
  fractionalHour,
  hexToRgb,
  isNightSky,
  layerTintVars,
  makeMover,
  parseHourOverride,
  skyAt,
  trafficTintVars,
} from '../shared/sky-layers'

describe('skyAt', () => {
  it('matches the key table exactly at key hours', () => {
    for (const k of SKY_KEYS) {
      const s = skyAt(k.h)
      expect(s.top, `top @${k.h}`).toEqual(hexToRgb(k.top))
      expect(s.bot, `bot @${k.h}`).toEqual(hexToRgb(k.bot))
      expect(s.tint, `tint @${k.h}`).toEqual(k.tint.map(hexToRgb))
      expect(s.haze).toBeCloseTo(k.haze, 10)
      expect(s.stars).toBeCloseTo(k.stars, 10)
    }
  })

  it('midday is neutral white tint (layers keep their own colours)', () => {
    expect(skyAt(12).tint).toEqual([
      [255, 255, 255],
      [255, 255, 255],
      [255, 255, 255],
    ])
    expect(skyAt(12).stars).toBe(0)
  })

  it('interpolates linearly between key points', () => {
    // 6.25 is halfway between 5:00 (dawn) and 7:30 (morning)
    const s = skyAt(6.25)
    const a = hexToRgb('#1d2452')
    const b = hexToRgb('#3b76c6')
    expect(s.top).toEqual(a.map((v, i) => Math.round(v + (b[i] - v) * 0.5)))
    expect(s.haze).toBeCloseTo((0.3 + 0.22) / 2, 10)
    expect(s.stars).toBeCloseTo(0.35 / 2, 10)
  })

  it('wraps the clock: 24 = 0, negatives and >24', () => {
    expect(skyAt(24)).toEqual(skyAt(0))
    expect(skyAt(-1)).toEqual(skyAt(23))
    expect(skyAt(36)).toEqual(skyAt(12))
  })

  it('has stars at night/twilight, none by day', () => {
    expect(isNightSky(skyAt(0).stars)).toBe(true)
    expect(isNightSky(skyAt(21.5).stars)).toBe(true)
    expect(isNightSky(skyAt(12).stars)).toBe(false)
    expect(isNightSky(skyAt(19).stars)).toBe(false)
  })

  it('names the nearest key point', () => {
    expect(skyAt(12).name).toBe('день')
    expect(skyAt(19).name).toBe('закат')
    expect(skyAt(1).name).toBe('ночь')
  })

  it('never yields out-of-range channels for any minute of the day', () => {
    for (let m = 0; m < 24 * 60; m++) {
      const s = skyAt(m / 60)
      for (const c of [s.top, s.bot, s.hazeColor, ...s.tint]) {
        for (const v of c) expect(v >= 0 && v <= 255 && Number.isInteger(v)).toBe(true)
      }
    }
  })
})

describe('tint css vars', () => {
  it('far layer gets full haze, islands 35%, near none', () => {
    const s = skyAt(0)
    expect(HAZE_K).toEqual([1, 0.35, 0])
    expect(layerTintVars(s, 0)['--haze']).toBe('0.45')
    expect(layerTintVars(s, 1)['--haze']).toBe('0.158')
    expect(layerTintVars(s, 2)['--haze']).toBe('0')
    expect(layerTintVars(s, 0)['--tint']).toBe('rgb(75, 90, 150)')
  })

  it('traffic uses islands tint and haze × 0.6', () => {
    const s = skyAt(0)
    expect(TRAFFIC_HAZE_K).toBe(0.6)
    expect(trafficTintVars(s)['--tint']).toBe(layerTintVars(s, 1)['--tint'])
    expect(trafficTintVars(s)['--haze']).toBe('0.27')
  })
})

describe('parseHourOverride (?hour= dev flag)', () => {
  it('reads decimal and HH:MM hours from the query or hash', () => {
    expect(parseHourOverride('?hour=19.5')).toBe(19.5)
    expect(parseHourOverride('?x=1&hour=7')).toBe(7)
    expect(parseHourOverride('?hour=19:30')).toBe(19.5)
    expect(parseHourOverride('', '#hour=3.25')).toBe(3.25)
    expect(parseHourOverride('?hour=24')).toBe(0)
    expect(parseHourOverride('?hour=0')).toBe(0)
  })
  it('ignores absent or invalid values', () => {
    expect(parseHourOverride('')).toBeNull()
    expect(parseHourOverride('?hour=')).toBeNull()
    expect(parseHourOverride('?hour=abc')).toBeNull()
    expect(parseHourOverride('?hour=25')).toBeNull()
    expect(parseHourOverride('?hour=-1')).toBeNull()
  })
})

describe('fractionalHour', () => {
  it('is hours + minutes / 60', () => {
    expect(fractionalHour(new Date(2026, 0, 1, 19, 30))).toBe(19.5)
    expect(fractionalHour(new Date(2026, 0, 1, 0, 0))).toBe(0)
  })
})

describe('makeMover', () => {
  const seq = (...v: number[]) => {
    let i = 0
    return () => v[i++ % v.length]
  }

  it('stays inside the configured ranges', () => {
    for (const kind of ['airship', 'plane'] as const) {
      const c = TRAFFIC_CONF[kind]
      for (const r of [0, 0.5, 0.999]) {
        const m = makeMover(1, kind, 0, () => r)
        expect(m.dur).toBeGreaterThanOrEqual(c.cross[0])
        expect(m.dur).toBeLessThanOrEqual(c.cross[1])
        expect(m.top).toBeGreaterThanOrEqual(c.top[0])
        expect(m.top).toBeLessThanOrEqual(c.top[1])
      }
    }
  })

  it('picks the direction randomly and starts mid-way with a negative delay', () => {
    // rand order: dur, dir, top
    expect(makeMover(1, 'plane', 0, seq(0, 0.2, 0)).dir).toBe(1)
    expect(makeMover(1, 'plane', 0, seq(0, 0.8, 0)).dir).toBe(-1)
    const m = makeMover(2, 'airship', 0.5, seq(0, 0, 0))
    expect(m.dur).toBe(75)
    expect(m.delay).toBe(-37.5)
    expect(makeMover(3, 'airship', 0, seq(0.5)).delay).toBeCloseTo(0, 10)
  })

  it('sprites are 22×10 and 12×5 art pixels, max 2 each', () => {
    expect([TRAFFIC_CONF.airship.w, TRAFFIC_CONF.airship.h]).toEqual([22, 10])
    expect([TRAFFIC_CONF.plane.w, TRAFFIC_CONF.plane.h]).toEqual([12, 5])
    expect(TRAFFIC_CONF.airship.max).toBe(2)
    expect(TRAFFIC_CONF.plane.max).toBe(2)
  })
})
