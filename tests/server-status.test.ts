import { describe, expect, it } from 'vitest'
import {
  formatPlayers,
  offlineStatus,
  parseHostPort,
  pickSrvTarget,
  signalBarsFromLatency,
} from '../shared/server-status'

describe('server status helpers', () => {
  it('parses host:port', () => {
    expect(parseHostPort('mc-asi.online')).toEqual({ host: 'mc-asi.online', port: 25565 })
    expect(parseHostPort('mc-asi.online:25566')).toEqual({ host: 'mc-asi.online', port: 25566 })
  })

  it('formats players and offline status', () => {
    expect(formatPlayers(offlineStatus('down'))).toBe('—')
    expect(
      formatPlayers({
        online: true,
        players: { online: 14, max: 20 },
        checkedAt: new Date().toISOString(),
      }),
    ).toBe('14/20')
  })

  it('maps latency to signal bars', () => {
    expect(signalBarsFromLatency(false)).toEqual({ active: 0, tone: 'off' })
    expect(signalBarsFromLatency(true, 42)).toEqual({ active: 4, tone: 'green' })
    expect(signalBarsFromLatency(true, 90)).toEqual({ active: 3, tone: 'green' })
    expect(signalBarsFromLatency(true, 150)).toEqual({ active: 2, tone: 'amber' })
    expect(signalBarsFromLatency(true, 250)).toEqual({ active: 1, tone: 'red' })
    expect(signalBarsFromLatency(true, undefined)).toEqual({ active: 1, tone: 'amber' })
  })

  it('picks lowest-priority SRV target', () => {
    expect(
      pickSrvTarget([
        { name: 'b.example.com.', port: 25566, priority: 10, weight: 1 },
        { name: 'a.example.com.', port: 25565, priority: 5, weight: 50 },
        { name: 'c.example.com.', port: 25567, priority: 5, weight: 10 },
      ]),
    ).toEqual({ host: 'a.example.com', port: 25565 })
    expect(pickSrvTarget([])).toBeNull()
  })
})

import {
  applyMaintenance,
  detectMaintenance,
  motdLooksLikeMaintenance,
  motdToPlainText,
} from '../shared/server-status'
import type { ServerStatus } from '../shared/types'

describe('maintenance detection', () => {
  const live = (over: Partial<ServerStatus> = {}): ServerStatus => ({
    online: true,
    players: { online: 0, max: 50 },
    version: '1.21.1',
    motd: 'Ikaria Online id:514264',
    checkedAt: new Date().toISOString(),
    ...over,
  })

  it('does not flag the real mc-asi.online:30975 response', () => {
    // Captured 2026-12-12: description "Ikaria Online id:514264", players 0/50, 1.21.1
    expect(detectMaintenance(live())).toBeNull()
    expect(applyMaintenance(live()).maintenance).toBeUndefined()
  })

  it.each([
    'Технические работы',
    '§cТЕХРАБОТЫ§r — вайп',
    'Сервер на обслуживании',
    'Wipe 14.12',
    'Server maintenance',
    'Whitelist only',
    'Вайтлист включён',
    'Вход по белому списку',
  ])('flags MOTD marker: %s', (motd) => {
    const reason = detectMaintenance(live({ motd }))
    expect(reason).toBe('motd')
  })

  it('flags players.max === 0 while online', () => {
    expect(detectMaintenance(live({ players: { online: 0, max: 0 } }))).toBe('max-players-zero')
  })

  it('flags the manifest switch, even when the server is unreachable', () => {
    const off: ServerStatus = { online: false, checkedAt: 'x', error: 'timeout' }
    expect(detectMaintenance(off, true)).toBe('manifest')
    const applied = applyMaintenance(off, true)
    expect(applied.maintenance).toBe(true)
    expect(applied.maintenanceReason).toBe('manifest')
  })

  it('does not flag an offline server without the manifest switch', () => {
    expect(detectMaintenance({ online: false, checkedAt: 'x' })).toBeNull()
    // MOTD markers only count with a live answer.
    expect(detectMaintenance({ online: false, motd: 'maintenance', checkedAt: 'x' })).toBeNull()
  })

  it('does not flag a missing player block or a normal busy server', () => {
    expect(detectMaintenance(live({ players: undefined }))).toBeNull()
    expect(detectMaintenance(live({ players: { online: 12, max: 50 }, motd: 'Добро пожаловать!' }))).toBeNull()
  })

  it('flattens MOTD components and colour codes', () => {
    expect(motdToPlainText('§aIkaria §lOnline')).toBe('Ikaria Online')
    expect(
      motdToPlainText({ text: 'Ikaria ', extra: [{ text: 'тех' }, { text: 'работы', extra: ['!'] }] }),
    ).toBe('Ikaria техработы!')
    expect(motdToPlainText(undefined)).toBe('')
    expect(motdLooksLikeMaintenance(motdToPlainText({ text: 'Технические работы' }))).toBe(true)
  })
})

import { MAINTENANCE_LABEL, presenceServerState } from '../shared/server-status'

describe('Discord RPC server state', () => {
  const base = { online: true, players: { online: 3, max: 50 }, checkedAt: 'x' }
  it('shows player count normally', () => {
    expect(presenceServerState(base)).toBe('Онлайн 3/50')
  })
  it('shows the maintenance label instead of the count', () => {
    expect(presenceServerState({ ...base, maintenance: true })).toBe(MAINTENANCE_LABEL)
    expect(MAINTENANCE_LABEL).toBe('Сервер на техническом обслуживании')
  })
  it('falls back to undefined when offline', () => {
    expect(presenceServerState({ online: false, checkedAt: 'x' })).toBeUndefined()
    expect(presenceServerState(null)).toBeUndefined()
  })
})
