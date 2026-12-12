/**
 * Time-of-day tint for the layered sky background (far clouds / islands / near clouds /
 * sky traffic). The sky gradient itself stays with `sky-phase.ts` + CSS; this module only
 * produces the per-hour colours that tint the transparent PNG layers (multiply + haze).
 *
 * Key points (hour → colours) are interpolated linearly in RGB, `hour` is fractional
 * (hours + minutes / 60).
 */

export type RGB = [number, number, number]

interface Key {
  h: number
  name: string
  top: string
  bot: string
  /** far, islands, near */
  tint: [string, string, string]
  haze: number
  stars: number
}

export const SKY_KEYS: readonly Key[] = [
  { h: 0, name: 'ночь', top: '#070b1e', bot: '#1c2b58', tint: ['#4b5a96', '#56669f', '#6977ad'], haze: 0.45, stars: 1 },
  { h: 5, name: 'рассвет', top: '#1d2452', bot: '#e08878', tint: ['#b08aa8', '#c49a9c', '#d6aaa8'], haze: 0.3, stars: 0.35 },
  { h: 7.5, name: 'утро', top: '#3b76c6', bot: '#ffd8a6', tint: ['#efdcc8', '#f6e4cc', '#fff0dc'], haze: 0.22, stars: 0 },
  { h: 12, name: 'день', top: '#1f5aa8', bot: '#94d0f2', tint: ['#ffffff', '#ffffff', '#ffffff'], haze: 0.22, stars: 0 },
  { h: 16.5, name: 'золотой час', top: '#3d64aa', bot: '#f5c47e', tint: ['#ffe2b6', '#ffd59e', '#ffe8c4'], haze: 0.24, stars: 0 },
  { h: 19, name: 'закат', top: '#3a2e6c', bot: '#ff7a48', tint: ['#e49686', '#ee9272', '#ffb292'], haze: 0.3, stars: 0.12 },
  { h: 21, name: 'сумерки', top: '#141a42', bot: '#6c4079', tint: ['#776aa0', '#8577ad', '#9586bd'], haze: 0.38, stars: 0.6 },
  { h: 24, name: 'ночь', top: '#070b1e', bot: '#1c2b58', tint: ['#4b5a96', '#56669f', '#6977ad'], haze: 0.45, stars: 1 },
]

/** Haze strength per layer: far, islands, near. */
export const HAZE_K = [1, 0.35, 0] as const
/** Haze strength for sky traffic sprites. */
export const TRAFFIC_HAZE_K = 0.6

export function hexToRgb(s: string): RGB {
  return [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16)) as RGB
}

export function mixRgb(a: RGB, b: RGB, t: number): RGB {
  return a.map((v, i) => Math.round(v + (b[i] - v) * t)) as RGB
}

export function rgbCss(c: RGB): string {
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`
}

export interface SkyColors {
  name: string
  top: RGB
  bot: RGB
  /** far, islands, near */
  tint: [RGB, RGB, RGB]
  haze: number
  hazeColor: RGB
  stars: number
}

export function skyAt(hour: number): SkyColors {
  const h = ((hour % 24) + 24) % 24
  let i = 0
  while (SKY_KEYS[i + 1].h < h) i++
  const a = SKY_KEYS[i]
  const b = SKY_KEYS[i + 1]
  const t = (h - a.h) / (b.h - a.h)
  const top = mixRgb(hexToRgb(a.top), hexToRgb(b.top), t)
  const bot = mixRgb(hexToRgb(a.bot), hexToRgb(b.bot), t)
  return {
    name: (t < 0.5 ? a : b).name,
    top,
    bot,
    tint: [0, 1, 2].map((j) => mixRgb(hexToRgb(a.tint[j]), hexToRgb(b.tint[j]), t)) as [RGB, RGB, RGB],
    haze: a.haze + (b.haze - a.haze) * t,
    hazeColor: mixRgb(bot, top, 0.3),
    stars: a.stars + (b.stars - a.stars) * t,
  }
}

/** Fractional local hour: hours + minutes / 60. */
export function fractionalHour(date: Date = new Date()): number {
  return date.getHours() + date.getMinutes() / 60
}

/**
 * Dev flag: `?hour=19.5` (also `#hour=19.5` or `?hour=19:30`) previews any time of day without
 * changing the system clock. Returns null when absent or invalid.
 */
export function parseHourOverride(search: string, hash = ''): number | null {
  const raw =
    new URLSearchParams(search.replace(/^\?/, '')).get('hour') ??
    new URLSearchParams(hash.replace(/^#\??/, '')).get('hour')
  if (raw == null || raw.trim() === '') return null
  const m = /^(\d{1,2}):(\d{2})$/.exec(raw.trim())
  const n = m ? Number(m[1]) + Number(m[2]) / 60 : Number(raw)
  if (!Number.isFinite(n) || n < 0 || n > 24) return null
  return n === 24 ? 0 : n
}

/** Night visuals (stars, plane beacon) on when the sky has more than 30% stars. */
export function isNightSky(stars: number): boolean {
  return stars > 0.3
}

/** CSS custom properties that tint one layer (index 0 far, 1 islands, 2 near). */
export function layerTintVars(sky: SkyColors, index: 0 | 1 | 2): Record<string, string> {
  return {
    '--tint': rgbCss(sky.tint[index]),
    '--haze-color': rgbCss(sky.hazeColor),
    '--haze': String(Math.round(sky.haze * HAZE_K[index] * 1000) / 1000),
  }
}

/** Tint for sky traffic sprites: islands tint + haze × 0.6. */
export function trafficTintVars(sky: SkyColors): Record<string, string> {
  return {
    '--tint': rgbCss(sky.tint[1]),
    '--haze-color': rgbCss(sky.hazeColor),
    '--haze': String(Math.round(sky.haze * TRAFFIC_HAZE_K * 1000) / 1000),
  }
}

export type TrafficKind = 'airship' | 'plane'

/** Sky traffic: sprite size in art pixels, crossing time [s], top [share of height], spawn gap [s]. */
export const TRAFFIC_CONF = {
  airship: { w: 22, h: 10, cross: [75, 115], top: [0.18, 0.45], gap: [40, 80], max: 2 },
  plane: { w: 12, h: 5, cross: [15, 25], top: [0.08, 0.31], gap: [15, 35], max: 2 },
} as const satisfies Record<
  TrafficKind,
  { w: number; h: number; cross: readonly number[]; top: readonly number[]; gap: readonly number[]; max: number }
>

export interface Mover {
  id: number
  kind: TrafficKind
  /** 1 = flies right (sprite faces right), -1 = flies left (mirrored). */
  dir: 1 | -1
  /** Share of the background height. */
  top: number
  /** Crossing duration, seconds. */
  dur: number
  /** Negative animation-delay (seconds) so that the mover starts mid-way. */
  delay: number
}

const lerp = (r: readonly number[], t: number) => r[0] + t * (r[1] - r[0])

/** Pure mover factory: `rand` is injected (Math.random in the app). `startAt` ∈ [0,1) = share of the path already flown. */
export function makeMover(id: number, kind: TrafficKind, startAt: number, rand: () => number): Mover {
  const c = TRAFFIC_CONF[kind]
  const dur = lerp(c.cross, rand())
  return {
    id,
    kind,
    dir: rand() < 0.5 ? 1 : -1,
    top: lerp(c.top, rand()),
    dur,
    delay: -startAt * dur,
  }
}
