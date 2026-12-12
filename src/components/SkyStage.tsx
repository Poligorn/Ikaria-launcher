import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { SKY_PHASES, getSkyPhaseForHour } from '@shared/sky-phase'
import { fractionalHour, parseHourOverride, skyAt } from '@shared/sky-layers'
import { SkyLayer } from './SkyLayers'
import { SkyTraffic } from './SkyTraffic'

/**
 * Stars in three depth layers that scroll sideways in an endless, seamless loop.
 *
 * Each layer is `STAR_TILES` identical tiles of `STAR_TILE_PX` width placed side by side and
 * translated by exactly one tile width (see `@keyframes star-scroll` in global.css), so the
 * loop point is invisible. Speeds in px/s = STAR_TILE_PX / animation-duration:
 * far ≈ 4, mid ≈ 6.7, near ≈ 10. Positions come from a seeded PRNG: deterministic, no storage.
 */
const STAR_TILE_PX = 1600
const STAR_TILES = 3

const STAR_LAYER_SPECS = [
  { depth: 'far', count: 18, seed: 11 },
  { depth: 'mid', count: 12, seed: 23 },
  { depth: 'near', count: 7, seed: 37 },
] as const

function mulberry32(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const STAR_LAYERS = STAR_LAYER_SPECS.map((spec) => {
  const rand = mulberry32(spec.seed)
  const stars = Array.from({ length: spec.count }, () => ({
    left: Math.round(rand() * 1000) / 10, // % of the tile
    top: Math.round((3 + rand() * 52) * 10) / 10, // upper part of the sky only
  }))
  return { depth: spec.depth, stars }
})

function PixelStars({ visible }: { visible: boolean }) {
  return (
    <div className={`sky-stars ${visible ? 'is-on' : ''}`} aria-hidden>
      {STAR_LAYERS.map((layer) => (
        <div key={layer.depth} className={`sky-stars-layer sky-stars-${layer.depth}`}>
          {Array.from({ length: STAR_TILES }, (_, tile) => (
            <div
              key={tile}
              className="sky-stars-tile"
              style={{ left: tile * STAR_TILE_PX, width: STAR_TILE_PX }}
            >
              {layer.stars.map((star) => (
                <i key={`${star.left}-${star.top}`} style={{ left: `${star.left}%`, top: `${star.top}%` }} />
              ))}
            </div>
          ))}
        </div>
      ))}
    </div>
  )
}

/** Dev preview: `index.html?hour=19.5` shows that time of day without touching the system clock. */
function readHourOverride(): number | null {
  if (typeof window === 'undefined') return null
  return parseHourOverride(window.location.search, window.location.hash)
}

export function SkyStage({ children, className = '' }: { children: ReactNode; className?: string }) {
  const override = useMemo(readHourOverride, [])
  const [hour, setHour] = useState<number>(() => override ?? fractionalHour())

  useEffect(() => {
    if (override != null) return
    const tick = () => setHour(fractionalHour())
    tick()
    const id = window.setInterval(tick, 60_000)
    return () => window.clearInterval(id)
  }, [override])

  const phase = getSkyPhaseForHour(hour)
  const sky = useMemo(() => skyAt(hour), [hour])
  const showStars = phase === 'night' || phase === 'dusk'

  return (
    <section className={`stage sky-phase-${phase} ${className}`.trim()} data-sky-phase={phase}>
      <div className="sky-layer" aria-hidden>
        {SKY_PHASES.map((p) => (
          <div
            key={p}
            className={`sky-gradient sky-gradient-${p}${p === phase ? ' is-active' : ''}`}
          />
        ))}
        <PixelStars visible={showStars} />
        <div className="sky-clouds-top" />
        <div className="sky-img-layers">
          <SkyLayer id="far" sky={sky} />
          <SkyTraffic sky={sky} />
          <SkyLayer id="islands" sky={sky} />
          <SkyLayer id="near" sky={sky} />
        </div>
      </div>
      <div className="stage-content">{children}</div>
    </section>
  )
}
