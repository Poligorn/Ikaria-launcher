import { describe, expect, it } from 'vitest'
import { formatPlayers, offlineStatus, parseHostPort } from '../shared/server-status'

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
})
