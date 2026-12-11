import type { ReactNode } from 'react'

export function SkyStage({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <section className={`stage ${className}`.trim()}>
      <div className="sky-layer" aria-hidden>
        <div className="sky-clouds-top" />
        <img className="sky-island pixel" src="/ui/island.png" alt="" />
        <div className="sky-clouds-bottom" />
      </div>
      <div className="stage-content">{children}</div>
    </section>
  )
}
