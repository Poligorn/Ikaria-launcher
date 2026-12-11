import type { ServerStatus } from './types'

/** Protocol version for 1.21.x status ping. */
export const MC_PROTOCOL_1_21_1 = 767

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
