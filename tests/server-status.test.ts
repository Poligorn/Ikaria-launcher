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
