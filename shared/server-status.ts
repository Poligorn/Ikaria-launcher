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

export const MAINTENANCE_LABEL = 'Сервер на техническом обслуживании'

/** Case-insensitive markers in the MOTD that mean maintenance / whitelist / wipe. */
export const MAINTENANCE_MOTD_MARKERS = [
  'техработ',
  'технически',
  'обслуживан',
  'вайп',
  'wipe',
  'maintenance',
  'whitelist',
  'white-list',
  'вайтлист',
  'белый список',
  'белом списке',
  'белому списку',
  'белого списка',
] as const

interface ChatComponent {
  text?: string
  extra?: unknown[]
  translate?: string
}

function flattenChat(node: unknown): string {
  if (node == null) return ''
  if (typeof node === 'string') return node
  if (typeof node === 'number' || typeof node === 'boolean') return String(node)
  if (Array.isArray(node)) return node.map(flattenChat).join('')
  if (typeof node === 'object') {
    const c = node as ChatComponent
    return `${c.text ?? ''}${(c.extra ?? []).map(flattenChat).join('')}`
  }
  return ''
}

/** Flatten a SLP `description` (string, chat component or array) to plain text without § codes. */
export function motdToPlainText(description: unknown): string {
  return flattenChat(description)
    .replace(/§[0-9a-fk-or]/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
}

export function motdLooksLikeMaintenance(motd: string | undefined): boolean {
  if (!motd) return false
  const text = motd.toLowerCase()
  return MAINTENANCE_MOTD_MARKERS.some((m) => text.includes(m))
}

export type MaintenanceReason = NonNullable<ServerStatus['maintenanceReason']>

/**
 * Decide whether the server is in maintenance / whitelist mode.
 *
 * Standard Server List Ping has NO whitelist/maintenance field, so this is heuristic:
 * 1. manifest flag (`server.maintenance` in launcher.json) — authoritative, works even if the
 *    server is unreachable;
 * 2. MOTD contains a marker (техработы, вайп, maintenance, whitelist, …);
 * 3. server answers but advertises `players.max === 0` (common for maintenance plugins).
 * Rules 2–3 need a live SLP answer. A whitelisted server that keeps its normal MOTD and
 * max players is indistinguishable from a normal one until a player tries to log in.
 */
export function detectMaintenance(
  status: ServerStatus,
  manifestFlag = false,
): MaintenanceReason | null {
  if (manifestFlag) return 'manifest'
  if (!status.online) return null
  if (motdLooksLikeMaintenance(status.motd)) return 'motd'
  if (status.players && status.players.max === 0) return 'max-players-zero'
  return null
}

export function applyMaintenance(status: ServerStatus, manifestFlag = false): ServerStatus {
  const reason = detectMaintenance(status, manifestFlag)
  return reason ? { ...status, maintenance: true, maintenanceReason: reason } : status
}

/** Discord RPC `state` line for the server: maintenance label, player count, or undefined. */
export function presenceServerState(status: ServerStatus | null | undefined): string | undefined {
  if (status?.maintenance) return MAINTENANCE_LABEL
  if (status?.online && status.players) return `Онлайн ${status.players.online}/${status.players.max}`
  return undefined
}
