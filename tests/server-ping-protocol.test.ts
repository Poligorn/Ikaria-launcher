import { describe, expect, it, vi } from 'vitest'
import { createServer } from 'node:net'
import {
  parseMcStatusIo,
  parseMcSrvStat,
  pingMinecraftServer,
  pingMinecraftServerHttpFallback,
  pingMinecraftServerTcp,
  readVarInt,
  resolveMinecraftAddress,
} from '../electron/services/server-ping'

function writeVarInt(value: number): Buffer {
  const bytes: number[] = []
  let v = value >>> 0
  do {
    let temp = v & 0x7f
    v >>>= 7
    if (v !== 0) temp |= 0x80
    bytes.push(temp)
  } while (v !== 0)
  return Buffer.from(bytes)
}

function statusPacket(json: object): Buffer {
  const payload = Buffer.from(JSON.stringify(json), 'utf8')
  const body = Buffer.concat([writeVarInt(0), writeVarInt(payload.length), payload])
  return Buffer.concat([writeVarInt(body.length), body])
}

function pongPacket(payload: Buffer): Buffer {
  const body = Buffer.concat([writeVarInt(1), payload])
  return Buffer.concat([writeVarInt(body.length), body])
}

describe('VarInt framing', () => {
  it('reads multi-byte VarInts and reports truncation', () => {
    expect(readVarInt(Buffer.from([0x00]), 0)).toEqual({ value: 0, size: 1 })
    expect(readVarInt(Buffer.from([0x80, 0x01]), 0)).toEqual({ value: 128, size: 2 })
    expect(() => readVarInt(Buffer.from([0x80]), 0)).toThrow(/truncated/i)
  })
})

describe('SRV resolution', () => {
  it('uses SRV target when records exist', async () => {
    const resolveSrv = vi.fn(async () => [
      { name: 'play.mc-asi.online.', port: 25566, priority: 0, weight: 5 },
    ])
    await expect(resolveMinecraftAddress('mc-asi.online', 25565, resolveSrv)).resolves.toEqual({
      host: 'play.mc-asi.online',
      port: 25566,
      fromSrv: true,
    })
    expect(resolveSrv).toHaveBeenCalledWith('_minecraft._tcp.mc-asi.online')
  })

  it('falls back to host:25565 when SRV is missing', async () => {
    const resolveSrv = vi.fn(async () => {
      throw Object.assign(new Error('querySrv ENODATA'), { code: 'ENODATA' })
    })
    await expect(resolveMinecraftAddress('mc-asi.online', 25565, resolveSrv)).resolves.toEqual({
      host: 'mc-asi.online',
      port: 25565,
      fromSrv: false,
    })
  })

  it('skips SRV for IPv4 literals', async () => {
    const resolveSrv = vi.fn()
    await expect(resolveMinecraftAddress('127.0.0.1', 25565, resolveSrv)).resolves.toEqual({
      host: '127.0.0.1',
      port: 25565,
      fromSrv: false,
    })
    expect(resolveSrv).not.toHaveBeenCalled()
  })
})

describe('server list ping', () => {
  it('parses a status response split across multiple TCP chunks + pong latency', async () => {
    const server = createServer((socket) => {
      let inbound = Buffer.alloc(0)
      let phase: 'handshake' | 'await-ping' | 'done' = 'handshake'

      socket.on('data', (chunk) => {
        inbound = Buffer.concat([inbound, chunk])

        if (phase === 'handshake' && inbound.length >= 10) {
          phase = 'await-ping'
          inbound = Buffer.alloc(0)
          const full = statusPacket({
            version: { name: '1.21.1' },
            players: { online: 14, max: 20 },
            description: 'Ikaria',
          })
          socket.write(full.subarray(0, 4))
          setTimeout(() => socket.write(full.subarray(4)), 20)
          return
        }

        if (phase === 'await-ping') {
          try {
            const len = readVarInt(inbound, 0)
            if (inbound.length < len.size + len.value) return
            const body = inbound.subarray(len.size, len.size + len.value)
            const id = readVarInt(body, 0)
            if (id.value === 0x01) {
              phase = 'done'
              const payload = body.subarray(id.size, id.size + 8)
              socket.write(pongPacket(payload.length === 8 ? payload : Buffer.alloc(8)))
            }
          } catch {
            /* wait for more bytes */
          }
        }
      })
    })

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const addr = server.address()
    if (!addr || typeof addr === 'string') throw new Error('no port')

    const status = await pingMinecraftServerTcp('127.0.0.1', addr.port, {
      timeout: 2500,
      connectHost: '127.0.0.1',
      connectPort: addr.port,
    })
    server.close()

    expect(status.online).toBe(true)
    expect(status.players).toEqual({ online: 14, max: 20 })
    expect(status.version).toBe('1.21.1')
    expect(status.latencyMs).toBeTypeOf('number')
  })

  it('reports offline when TCP connect fails and HTTP fallback is skipped', async () => {
    const status = await pingMinecraftServer('127.0.0.1', 1, {
      timeout: 400,
      skipHttpFallback: true,
    })
    expect(status.online).toBe(false)
  })

  it('uses HTTP fallback when TCP fails', async () => {
    const fetchImpl = vi.fn(async () => {
      return {
        ok: true,
        async json() {
          return {
            online: true,
            players: { online: 7, max: 100 },
            version: { name_clean: '1.21.1' },
            roundTripLatency: 55,
          }
        },
      } as Response
    })

    const status = await pingMinecraftServer('127.0.0.1', 1, {
      timeout: 300,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })

    expect(status.online).toBe(true)
    expect(status.players).toEqual({ online: 7, max: 100 })
    expect(status.latencyMs).toBe(55)
    expect(fetchImpl).toHaveBeenCalled()
    expect(String(fetchImpl.mock.calls[0]?.[0])).toContain('api.mcstatus.io')
  })
})

describe('HTTP status parsers', () => {
  it('parses mcstatus.io online/offline', () => {
    expect(
      parseMcStatusIo({
        online: true,
        players: { online: 3, max: 50 },
        version: { name_clean: '1.21.1' },
        roundTripLatency: 33,
      }),
    ).toMatchObject({
      online: true,
      players: { online: 3, max: 50 },
      version: '1.21.1',
      latencyMs: 33,
    })
    expect(parseMcStatusIo({ online: false })?.online).toBe(false)
  })

  it('parses mcsrvstat.us online/offline', () => {
    expect(
      parseMcSrvStat({
        online: true,
        players: { online: 1, max: 20 },
        version: '1.21.1',
      }),
    ).toMatchObject({
      online: true,
      players: { online: 1, max: 20 },
      version: '1.21.1',
    })
    expect(parseMcSrvStat({ online: false })?.online).toBe(false)
  })

  it('falls through to mcsrvstat when mcstatus.io fails', async () => {
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      const href = String(url)
      if (href.includes('mcstatus.io')) {
        return { ok: false, status: 503 } as Response
      }
      return {
        ok: true,
        async json() {
          return { online: true, players: { online: 2, max: 40 }, version: '1.21.1' }
        },
      } as Response
    })

    const status = await pingMinecraftServerHttpFallback(
      'mc-asi.online',
      25565,
      fetchImpl as unknown as typeof fetch,
    )
    expect(status.online).toBe(true)
    expect(status.players).toEqual({ online: 2, max: 40 })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })
})
