import { describe, expect, it } from 'vitest'
import { createServer } from 'node:net'
import { pingMinecraftServer } from '../electron/services/server-ping'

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

describe('server list ping', () => {
  it('parses a fake status response', async () => {
    const server = createServer((socket) => {
      let buf = Buffer.alloc(0)
      socket.on('data', (chunk) => {
        buf = Buffer.concat([buf, chunk])
        // After handshake+status request, reply with JSON status
        if (buf.length < 10) return
        const payload = Buffer.from(
          JSON.stringify({
            version: { name: '1.21.1' },
            players: { online: 14, max: 20 },
            description: 'Ikaria',
          }),
          'utf8',
        )
        const body = Buffer.concat([writeVarInt(0), writeVarInt(payload.length), payload])
        const packet = Buffer.concat([writeVarInt(body.length), body])
        socket.write(packet)
      })
    })

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
    const addr = server.address()
    if (!addr || typeof addr === 'string') throw new Error('no port')

    const status = await pingMinecraftServer('127.0.0.1', addr.port, 2000)
    server.close()

    expect(status.online).toBe(true)
    expect(status.players).toEqual({ online: 14, max: 20 })
    expect(status.version).toBe('1.21.1')
  })
})
