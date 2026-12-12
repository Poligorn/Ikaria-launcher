import { useEffect, useRef, useState, type CSSProperties } from 'react'
import {
  TRAFFIC_CONF,
  isNightSky,
  makeMover,
  trafficTintVars,
  type Mover,
  type SkyColors,
  type TrafficKind,
} from '@shared/sky-layers'
import { layerImageStyle } from './SkyLayers'

const SPRITES: Record<TrafficKind, string> = {
  airship: './bg/sprites/airship.png',
  plane: './bg/sprites/plane.png',
}

const rand = (r: readonly number[]) => r[0] + Math.random() * (r[1] - r[0])

/** Airships and planes drifting across the sky (between far clouds and islands). */
export function SkyTraffic({ sky }: { sky: SkyColors }) {
  const [movers, setMovers] = useState<Mover[]>([])
  const uid = useRef(0)

  useEffect(() => {
    const timers: number[] = []
    const reduced =
      typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
    // Count of live movers per kind, tracked outside React state so timers stay simple.
    const live: Record<TrafficKind, number> = { airship: 0, plane: 0 }

    const spawn = (kind: TrafficKind, startAt = 0) => {
      const c = TRAFFIC_CONF[kind]
      if (live[kind] >= c.max) return
      const m = makeMover(++uid.current, kind, startAt, Math.random)
      live[kind]++
      setMovers((prev) => [...prev, m])
      timers.push(
        window.setTimeout(
          () => {
            live[kind]--
            setMovers((prev) => prev.filter((x) => x.id !== m.id))
          },
          m.dur * (1 - startAt) * 1000,
        ),
      )
    }
    const loop = (kind: TrafficKind) => {
      timers.push(
        window.setTimeout(() => {
          spawn(kind)
          loop(kind)
        }, rand(TRAFFIC_CONF[kind].gap) * 1000),
      )
    }

    if (reduced) {
      spawn('airship', 0.4)
      spawn('plane', 0.6)
    } else {
      spawn('airship', Math.random())
      spawn('plane', Math.random())
      loop('airship')
      loop('plane')
    }
    return () => {
      timers.forEach((t) => window.clearTimeout(t))
      setMovers([])
    }
  }, [])

  const night = isNightSky(sky.stars)
  return (
    <div
      className={`sky-traffic${night ? ' night' : ''}`}
      style={trafficTintVars(sky) as CSSProperties}
      aria-hidden
    >
      {movers.map((m) => (
        <div
          key={m.id}
          className={`mover ${m.kind} ${m.dir < 0 ? 'left' : 'right'}`}
          style={
            {
              top: `${m.top * 100}%`,
              animationDuration: `${m.dur}s`,
              animationDelay: `${m.delay}s`,
              '--w': TRAFFIC_CONF[m.kind].w,
              '--h': TRAFFIC_CONF[m.kind].h,
            } as CSSProperties
          }
        >
          <div className="sprite" style={layerImageStyle(SPRITES[m.kind])}>
            {m.kind === 'plane' && <i className="light" />}
          </div>
        </div>
      ))}
    </div>
  )
}
