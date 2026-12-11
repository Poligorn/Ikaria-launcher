import { useEffect, useState, type ReactNode } from 'react'
import { SKY_PHASES, getSkyPhase, type SkyPhase } from '@shared/sky-phase'

function PixelClouds({ phase }: { phase: SkyPhase }) {
  return (
    <svg
      className={`sky-clouds-svg sky-clouds-${phase}`}
      viewBox="0 0 320 72"
      preserveAspectRatio="none"
      aria-hidden
    >
      <g className="sky-clouds-fill-main">
        <path d="M0 52h18v4H0zm6 4h28v6H6zm12 6h36v6H18zm8 6h48v4H26z" />
        <path d="M70 44h22v4H70zm8 4h34v6H78zm14 6h42v6H92zm10 6h52v4H102z" />
        <path d="M160 48h26v4h-26zm10 4h40v6h-40zm16 6h48v6h-48zm12 6h56v4h-56z" />
        <path d="M240 42h24v4h-24zm8 4h36v6h-36zm14 6h44v6h-44zm12 6h50v4h-50z" />
        <path d="M40 58h60v8H40zm120 4h80v6h-80zm90-2h70v8h-70z" />
      </g>
      <g className="sky-clouds-fill-soft" opacity="0.92">
        <path d="M20 60h50v8H20zm100 2h70v8h-70zm180 0h60v10h-60z" />
      </g>
    </svg>
  )
}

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

export function SkyStage({ children, className = '' }: { children: ReactNode; className?: string }) {
  const [phase, setPhase] = useState<SkyPhase>(() => getSkyPhase())

  useEffect(() => {
    const tick = () => setPhase(getSkyPhase())
    tick()
    const id = window.setInterval(tick, 60_000)
    return () => window.clearInterval(id)
  }, [])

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
        <div className="sky-clouds-bottom">
          <PixelClouds phase={phase} />
        </div>
      </div>
      <div className="stage-content">{children}</div>
    </section>
  )
}
