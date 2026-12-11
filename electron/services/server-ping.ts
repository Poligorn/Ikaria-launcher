import { connect } from 'node:net'
import { MC_PROTOCOL_1_21_1, offlineStatus, parseHostPort } from '../../shared/server-status'
import type { ServerStatus } from '../../shared/types'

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

function writeString(str: string): Buffer {
  const data = Buffer.from(str, 'utf8')
  return Buffer.concat([writeVarInt(data.length), data])
}

function readVarInt(buf: Buffer, offset: number): { value: number; size: number } {
  let numRead = 0
  let result = 0
  let read: number
  do {
    if (offset + numRead >= buf.length) throw new Error('VarInt truncated')
    read = buf[offset + numRead]
    const value = read & 0x7f
    result |= value << (7 * numRead)
    numRead++
    if (numRead > 5) throw new Error('VarInt too big')
  } while ((read & 0x80) !== 0)
  return { value: result, size: numRead }
}

function packet(id: number, payload: Buffer): Buffer {
  const idBuf = writeVarInt(id)
  const length = writeVarInt(idBuf.length + payload.length)
  return Buffer.concat([length, idBuf, payload])
}

/**
 * Minecraft Server List Ping (status protocol), no @xmcl/client dependency.
 * https://wiki.vg/Server_List_Ping
 */
export async function pingMinecraftServer(
  host: string,
  port = 25565,
  timeout = 5000,
): Promise<ServerStatus> {
  const parsed = parseHostPort(host.includes(':') && !host.startsWith('[') ? host : `${host}:${port}`, port)
  const started = Date.now()

  return new Promise((resolve) => {
    const socket = connect({ host: parsed.host, port: parsed.port })
    let buf = Buffer.alloc(0)
    let settled = false

    const done = (status: ServerStatus) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(status)
    }

    const timer = setTimeout(() => done(offlineStatus('timeout')), timeout)

    socket.on('connect', () => {
      const handshake = packet(
        0x00,
        Buffer.concat([
          writeVarInt(MC_PROTOCOL_1_21_1),
          writeString(parsed.host),
          (() => {
            const p = Buffer.alloc(2)
            p.writeUInt16BE(parsed.port)
            return p
          })(),
          writeVarInt(1), // next state: status
        ]),
      )
      const statusReq = packet(0x00, Buffer.alloc(0))
      socket.write(Buffer.concat([handshake, statusReq]))
    })

    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk])
      try {
        const len = readVarInt(buf, 0)
        if (buf.length < len.size + len.value) return
        const packetBuf = buf.subarray(len.size, len.size + len.value)
        const packetId = readVarInt(packetBuf, 0)
        if (packetId.value !== 0x00) {
          done(offlineStatus('unexpected packet'))
          return
        }
        const strLen = readVarInt(packetBuf, packetId.size)
        const jsonStart = packetId.size + strLen.size
        const json = packetBuf.subarray(jsonStart, jsonStart + strLen.value).toString('utf8')
        const data = JSON.parse(json) as {
          version?: { name?: string }
          players?: { online: number; max: number }
          description?: unknown
        }
        clearTimeout(timer)
        done({
          online: true,
          players: data.players
            ? { online: data.players.online, max: data.players.max }
            : undefined,
          version: data.version?.name,
          latencyMs: Date.now() - started,
          motd:
            typeof data.description === 'string'
              ? data.description
              : JSON.stringify(data.description ?? ''),
          checkedAt: new Date().toISOString(),
        })
      } catch (err) {
        clearTimeout(timer)
        done(offlineStatus(err instanceof Error ? err.message : String(err)))
      }
    })

    socket.on('error', (err) => {
      clearTimeout(timer)
      done(offlineStatus(err.message))
    })
  })
}
