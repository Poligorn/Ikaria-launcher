import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, extname, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * The packaged app loads out/renderer/index.html via file://, so any root-relative asset URL
 * ("/ui/...", url("/...")) resolves to the filesystem root (file:///ui/...) and breaks.
 * These checks scan the sources and the production build.
 */

function walk(dir: string, exts: string[]): string[] {
  const out: string[] = []
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) out.push(...walk(p, exts))
    else if (exts.includes(extname(p))) out.push(p)
  }
  return out
}

const ROOT_RELATIVE = [
  /\b(?:src|href|srcSet|poster)\s*=\s*["']\/(?!\/)/g, // src="/..."
  /\b(?:src|href)\s*:\s*["'`]\/(?!\/)/g, // compiled JSX: src: "/..."
  /url\(\s*["']?\/(?!\/)/g, // url(/...)
  /["'`]\/(?:ui|fonts|icons|images|img|assets)\/[^"'`]*["'`]/g,
]

function rootRelativeHits(file: string): string[] {
  // The dev entry "/src/main.tsx" is rewritten by Vite to ./assets/... (checked on the build).
  const text = readFileSync(file, 'utf8').replace('src="/src/main.tsx"', '')
  const hits: string[] = []
  for (const re of ROOT_RELATIVE) for (const m of text.matchAll(re)) hits.push(m[0])
  return hits
}

describe('asset paths in sources', () => {
  const files = [...walk('src', ['.ts', '.tsx', '.css']), 'index.html', ...walk('src/styles', ['.css'])]
  it('has no root-relative asset URLs in src/ or index.html', () => {
    const bad = [...new Set(files)].flatMap((f) => rootRelativeHits(f).map((h) => `${f}: ${h}`))
    expect(bad).toEqual([])
  })
  it('the logo is referenced relatively', () => {
    for (const f of ['src/pages/HomePage.tsx']) {
      expect(readFileSync(f, 'utf8')).toContain('src="./ui/logo-aeronautics-ikaria.png"')
    }
  })
  it('the sky layers and sprites use relative ./bg/ URLs only', () => {
    const files = ['src/components/SkyLayers.tsx', 'src/components/SkyTraffic.tsx']
    const refs = files.flatMap((f) =>
      [...readFileSync(f, 'utf8').matchAll(/['"`](\.?\/?bg\/[^'"`]+\.png)['"`]/g)].map((m) => m[1]),
    )
    expect(refs.sort()).toEqual([
      './bg/layer-far.png',
      './bg/layer-islands.png',
      './bg/layer-near.png',
      './bg/sprites/airship.png',
      './bg/sprites/plane.png',
    ])
    for (const r of refs) expect(r.startsWith('./')).toBe(true)
  })
  it('the sky art exists in public/ with the documented sizes', () => {
    const size = (f: string) => {
      const b = readFileSync(join('public', f))
      expect(b.subarray(1, 4).toString()).toBe('PNG')
      return [b.readUInt32BE(16), b.readUInt32BE(20)]
    }
    expect(size('bg/layer-far.png')).toEqual([3200, 900])
    expect(size('bg/layer-near.png')).toEqual([3200, 900])
    expect(size('bg/layer-islands.png')).toEqual([1600, 900])
    expect(size('bg/sprites/airship.png')).toEqual([88, 40])
    expect(size('bg/sprites/plane.png')).toEqual([48, 20])
  })
  it('the renderer is built with a relative base', () => {
    expect(readFileSync('electron.vite.config.ts', 'utf8')).toMatch(/base:\s*['"]\.\//)
  })
})

const out = 'out/renderer'
describe.skipIf(!existsSync(join(out, 'index.html')))('asset paths in the production build (out/renderer)', () => {
  it('has no root-relative asset URLs', () => {
    const files = [join(out, 'index.html'), ...walk(join(out, 'assets'), ['.js', '.css'])]
    const bad = files.flatMap((f) => rootRelativeHits(f).map((h) => `${f}: ${h}`))
    expect(bad).toEqual([])
  })

  it('index.html references the bundle with relative paths', () => {
    const html = readFileSync(join(out, 'index.html'), 'utf8')
    const refs = [...html.matchAll(/\b(?:src|href)="([^"]+)"/g)].map((m) => m[1])
    expect(refs.length).toBeGreaterThan(0)
    for (const r of refs) expect(r.startsWith('./')).toBe(true)
  })

  it('every referenced local file exists in out/renderer', () => {
    const missing: string[] = []
    const check = (from: string, ref: string) => {
      if (/^(?:https?:|data:|blob:|\/\/|#)/.test(ref)) return
      const clean = ref.split(/[?#]/)[0]
      if (!clean) return
      const abs = clean.startsWith('/') ? join(out, clean) : resolve(dirname(from), clean)
      if (!existsSync(abs)) missing.push(`${from} → ${ref}`)
    }
    const html = readFileSync(join(out, 'index.html'), 'utf8')
    for (const m of html.matchAll(/\b(?:src|href)="([^"]+)"/g)) check(join(out, 'index.html'), m[1])
    for (const css of walk(join(out, 'assets'), ['.css'])) {
      for (const m of readFileSync(css, 'utf8').matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)) check(css, m[1])
    }
    for (const js of walk(join(out, 'assets'), ['.js'])) {
      const text = readFileSync(js, 'utf8')
      for (const m of text.matchAll(/["'`](\.{1,2}\/[^"'`\s]+\.(?:png|jpe?g|svg|webp|gif|woff2?|ttf))["'`]/g)) {
        // JS chunks live in assets/, but runtime paths like "./ui/..." are relative to index.html
        const rel = m[1]
        const ok = existsSync(resolve(dirname(js), rel)) || existsSync(resolve(out, rel))
        if (!ok) missing.push(`${js} → ${rel}`)
      }
    }
    expect(missing).toEqual([])
  })

  it('ships the sky layers and sprites that the bundle references', () => {
    for (const f of [
      'layer-far.png',
      'layer-islands.png',
      'layer-near.png',
      'sprites/airship.png',
      'sprites/plane.png',
    ]) {
      expect(existsSync(join(out, 'bg', f)), f).toBe(true)
    }
  })

  it('ships the logo file that the bundle references', () => {
    expect(existsSync(join(out, 'ui', 'logo-aeronautics-ikaria.png'))).toBe(true)
  })
})
