import { useEffect, useRef, useState } from 'react'
import type { AuthProvider } from '@shared/types'

interface Props {
  name?: string
  provider?: AuthProvider
  size?: number
}

/** 8x8 face (8,8) + hat overlay (40,8) of a Minecraft skin texture. */
const FACE = [8, 8, 8, 8] as const
const HAT = [40, 8, 8, 8] as const

/**
 * Player head avatar. Loads the skin through the main process (Ely.by → Mojang, cached),
 * crops the head on a canvas without smoothing so pixels stay crisp, and falls back
 * to the pixel placeholder when the player has no skin.
 */
export function SkinHead({ name, provider = 'offline', size = 36 }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const [skin, setSkin] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setSkin(null)
    if (!name) return
    window.ikaria
      .getSkin(name, provider)
      .then((url) => {
        if (!cancelled) setSkin(url)
      })
      .catch(() => {
        if (!cancelled) setSkin(null)
      })
    return () => {
      cancelled = true
    }
  }, [name, provider])

  useEffect(() => {
    const canvas = canvasRef.current
    if (!skin || !canvas) return
    const img = new Image()
    let cancelled = false
    img.onload = () => {
      if (cancelled) return
      const ctx = canvas.getContext('2d')
      if (!ctx) return
      ctx.imageSmoothingEnabled = false
      ctx.clearRect(0, 0, canvas.width, canvas.height)
      ctx.drawImage(img, ...FACE, 0, 0, canvas.width, canvas.height)
      // Legacy 64x32 skins have no valid hat layer at this position — only draw on 64x64.
      if (img.naturalHeight >= 64) {
        ctx.drawImage(img, ...HAT, 0, 0, canvas.width, canvas.height)
      }
    }
    img.onerror = () => {
      if (!cancelled) setSkin(null)
    }
    img.src = skin
    return () => {
      cancelled = true
    }
  }, [skin])

  if (!skin) return <div className="avatar" aria-hidden />
  return (
    <canvas
      ref={canvasRef}
      className="avatar avatar-skin"
      width={size}
      height={size}
      aria-hidden
    />
  )
}
