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
 * Stars in three depth layers. Each layer drifts extremely slowly (CSS-only,
 * transform: translate3d — see `.sky-stars-layer` in global.css) at a different
 * speed/direction, which gives a subtle parallax feel. [left %, top %]
 */
const STAR_LAYERS: Array<{ depth: 'far' | 'mid' | 'near'; stars: Array<[number, number]> }> = [
  {
    depth: 'far',
    stars: [
      [5, 20], [12, 6], [23, 34], [33, 22], [46, 30], [56, 14],
      [68, 36], [79, 20], [86, 8], [95, 28], [38, 6], [72, 4],
    ],
  },
  {
    depth: 'mid',
    stars: [
      [8, 12], [27, 9], [52, 7], [74, 11], [91, 16], [18, 28], [63, 22], [41, 18],
    ],
  },
  {
    depth: 'near',
    stars: [
      [14, 42], [36, 36], [58, 40], [82, 31], [88, 38],
    ],
  },
]

function PixelStars({ visible }: { visible: boolean }) {
  return (
    <div className={`sky-stars ${visible ? 'is-on' : ''}`} aria-hidden>
      {STAR_LAYERS.map((layer) => (
        <div key={layer.depth} className={`sky-stars-layer sky-stars-${layer.depth}`}>
          {layer.stars.map(([left, top]) => (
            <i key={`${left}-${top}`} style={{ left: `${left}%`, top: `${top}%` }} />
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
