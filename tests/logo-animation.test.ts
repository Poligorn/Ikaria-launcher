import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('logo levitation animation', () => {
  const css = readFileSync('src/styles/global.css', 'utf8')

  it('applies a gentle vertical float to .logo-img', () => {
    expect(css).toContain('@keyframes logo-levitate')
    expect(css).toMatch(/animation:\s*logo-levitate\s+[\d.]+s\s+ease-in-out\s+infinite/)
    // Top peak stays at -5px; bottom dips slightly to +1px (~20% of upward amplitude).
    expect(css).toMatch(/transform:\s*translate3d\(0,\s*1px,\s*0\)/)
    expect(css).toMatch(/transform:\s*translate3d\(0,\s*-5px,\s*0\)/)
  })

  it('disables the animation when prefers-reduced-motion: reduce', () => {
    // The logo-specific reduced-motion block sits right after @keyframes logo-levitate.
    const afterKeyframes = css.slice(css.indexOf('@keyframes logo-levitate'))
    expect(afterKeyframes).toMatch(
      /@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{\s*\.logo-img\s*\{[^}]*animation:\s*none/,
    )
  })
})
