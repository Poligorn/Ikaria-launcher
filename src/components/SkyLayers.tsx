import { type CSSProperties } from 'react'
import { layerTintVars, type SkyColors } from '@shared/sky-layers'

/**
 * Layered PNG sky (above the gradient, below the UI): far clouds → [traffic] → islands → near clouds.
 * Each layer is multiplied with the hour tint and covered by a haze, both only on opaque pixels.
 *
 * All URLs are relative to index.html ("./bg/…"): the packaged app loads it via file://, so
 * root-relative URLs would break. They are set inline (not via CSS vars) so they resolve against
 * the document, not against the stylesheet.
 */
const LAYERS = [
  { id: 'far', src: './bg/layer-far.png' },
  { id: 'islands', src: './bg/layer-islands.png' },
  { id: 'near', src: './bg/layer-near.png' },
] as const

export function layerImageStyle(src: string): CSSProperties {
  const url = `url(${src})`
  return { backgroundImage: url, WebkitMaskImage: url, maskImage: url }
}

export function SkyLayer({ id, sky }: { id: (typeof LAYERS)[number]['id']; sky: SkyColors }) {
  const index = LAYERS.findIndex((l) => l.id === id) as 0 | 1 | 2
  return (
    <div
      className={`sky-img-layer sky-${id}`}
      style={{ ...layerImageStyle(LAYERS[index].src), ...layerTintVars(sky, index) } as CSSProperties}
    />
  )
}
