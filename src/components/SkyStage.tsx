import type { ReactNode } from 'react'

function PixelClouds() {
  return (
    <svg className="sky-clouds-svg" viewBox="0 0 320 72" preserveAspectRatio="none" aria-hidden>
      <g fill="#f2f7fc">
        <path d="M0 52h18v4H0zm6 4h28v6H6zm12 6h36v6H18zm8 6h48v4H26z" />
        <path d="M70 44h22v4H70zm8 4h34v6H78zm14 6h42v6H92zm10 6h52v4H102z" />
        <path d="M160 48h26v4h-26zm10 4h40v6h-40zm16 6h48v6h-48zm12 6h56v4h-56z" />
        <path d="M240 42h24v4h-24zm8 4h36v6h-36zm14 6h44v6h-44zm12 6h50v4h-50z" />
        <path d="M40 58h60v8H40zm120 4h80v6h-80zm90-2h70v8h-70z" />
      </g>
      <g fill="#e4eef8" opacity="0.92">
        <path d="M20 60h50v8H20zm100 2h70v8h-70zm180 0h60v10h-60z" />
      </g>
    </svg>
  )
}

export function SkyStage({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <section className={`stage ${className}`.trim()}>
      <div className="sky-layer" aria-hidden>
        <div className="sky-clouds-top" />
        <img className="sky-island pixel" src="/ui/island.png" alt="" />
        <div className="sky-clouds-bottom">
          <PixelClouds />
        </div>
      </div>
      <div className="stage-content">{children}</div>
    </section>
  )
}
