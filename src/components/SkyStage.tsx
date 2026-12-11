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

function PixelStars({ visible }: { visible: boolean }) {
  return (
    <div className={`sky-stars ${visible ? 'is-on' : ''}`} aria-hidden>
      <i style={{ left: '8%', top: '12%' }} />
      <i style={{ left: '18%', top: '28%' }} />
      <i style={{ left: '27%', top: '9%' }} />
      <i style={{ left: '41%', top: '18%' }} />
      <i style={{ left: '52%', top: '7%' }} />
      <i style={{ left: '63%', top: '22%' }} />
      <i style={{ left: '74%', top: '11%' }} />
      <i style={{ left: '82%', top: '31%' }} />
      <i style={{ left: '91%', top: '16%' }} />
      <i style={{ left: '14%', top: '42%' }} />
      <i style={{ left: '36%', top: '36%' }} />
      <i style={{ left: '58%', top: '40%' }} />
      <i style={{ left: '88%', top: '38%' }} />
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
