import type { ServerStatus } from './types'

/** Protocol version for 1.21.x status ping (-1 also accepted by many servers). */
export const MC_PROTOCOL_1_21_1 = 767

export type SignalTone = 'off' | 'green' | 'amber' | 'red'

export interface SignalBars {
  /** How many of the 4 bars should light up (0 when offline). */
  active: 0 | 1 | 2 | 3 | 4
  tone: SignalTone
}

export function parseHostPort(host: string, defaultPort = 25565): { host: string; port: number } {
  if (host.includes(']:')) {
    const [h, p] = host.split(']:')
    return { host: h.replace('[', ''), port: Number(p) || defaultPort }
  }
  if (host.startsWith('[')) {
    return { host: host.slice(1, -1), port: defaultPort }
  }
  const idx = host.lastIndexOf(':')
  if (idx > 0 && !host.includes('::')) {
    const maybePort = Number(host.slice(idx + 1))
    if (Number.isFinite(maybePort)) {
      return { host: host.slice(0, idx), port: maybePort }
    }
  }
  return { host, port: defaultPort }
}

export function offlineStatus(error?: string): ServerStatus {
  return {
    online: false,
    checkedAt: new Date().toISOString(),
    error,
  }
}

export function formatPlayers(status: ServerStatus): string {
  if (!status.online || !status.players) return '—'
  return `${status.players.online}/${status.players.max}`
}

/**
 * Map online + latency to 1–4 signal bars.
 * Offline → 0 muted bars. Online: <60ms 4 green, <120ms 3 green, <200ms 2 amber, else 1 red.
 */
export function signalBarsFromLatency(online: boolean, latencyMs?: number | null): SignalBars {
  if (!online) return { active: 0, tone: 'off' }
  if (latencyMs == null || !Number.isFinite(latencyMs)) return { active: 1, tone: 'amber' }
  if (latencyMs < 60) return { active: 4, tone: 'green' }
  if (latencyMs < 120) return { active: 3, tone: 'green' }
  if (latencyMs < 200) return { active: 2, tone: 'amber' }
  return { active: 1, tone: 'red' }
}

/** Prefer lowest priority, then highest weight (Minecraft SRV convention). */
export function pickSrvTarget(
  records: Array<{ name: string; port: number; priority: number; weight: number }>,
): { host: string; port: number } | null {
  if (!records.length) return null
  const sorted = [...records].sort((a, b) => a.priority - b.priority || b.weight - a.weight)
  const top = sorted[0]
  const host = top.name.replace(/\.$/, '')
  return { host, port: top.port }
}
