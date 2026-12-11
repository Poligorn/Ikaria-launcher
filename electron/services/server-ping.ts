import { promises as dns } from 'node:dns'
import { connect } from 'node:net'
import {
  MC_PROTOCOL_1_21_1,
  motdToPlainText,
  offlineStatus,
  parseHostPort,
  pickSrvTarget,
} from '../../shared/server-status'
import type { ServerStatus } from '../../shared/types'

export type ResolveSrvFn = typeof dns.resolveSrv
export type FetchFn = typeof fetch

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

export function readVarInt(buf: Buffer, offset: number): { value: number; size: number } {
  let numRead = 0
  let result = 0
  let read: number
  do {
    if (offset + numRead >= buf.length) {
      const err = new Error('VarInt truncated')
      ;(err as Error & { code?: string }).code = 'VARINT_TRUNCATED'
      throw err
    }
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

function isTruncated(err: unknown): boolean {
  return (
    !!err &&
    typeof err === 'object' &&
    ((err as { code?: string }).code === 'VARINT_TRUNCATED' ||
      (err as Error).message === 'VarInt truncated')
  )
}

/**
 * Resolve Minecraft Java endpoint via DNS SRV `_minecraft._tcp.<host>`,
 * falling back to host:defaultPort when no SRV record exists.
 */
export async function resolveMinecraftAddress(
  host: string,
  defaultPort = 25565,
  resolveSrv: ResolveSrvFn = dns.resolveSrv.bind(dns),
): Promise<{ host: string; port: number; fromSrv: boolean }> {
  const parsed = parseHostPort(host, defaultPort)
  const looksIp = /^\d{1,3}(\.\d{1,3}){3}$/.test(parsed.host) || parsed.host.startsWith('[')
  if (looksIp) {
    return { host: parsed.host, port: parsed.port, fromSrv: false }
  }

  try {
    const records = await resolveSrv(`_minecraft._tcp.${parsed.host}`)
    const picked = pickSrvTarget(records)
    if (picked) {
      return { host: picked.host, port: picked.port, fromSrv: true }
    }
  } catch {
    /* ENODATA / ENOTFOUND → fall through */
  }
  return { host: parsed.host, port: parsed.port || defaultPort, fromSrv: false }
}

interface StatusJson {
  version?: { name?: string }
  players?: { online: number; max: number }
  description?: unknown
}

function statusFromJson(data: StatusJson, latencyMs: number): ServerStatus {
  return {
    online: true,
    players: data.players
      ? { online: data.players.online, max: data.players.max }
      : undefined,
    version: data.version?.name,
    latencyMs,
    motd: motdToPlainText(data.description),
    checkedAt: new Date().toISOString(),
  }
}

export interface TcpPingOptions {
  timeout?: number
  protocol?: number
  /** TCP connect target (after SRV). Defaults to host/port args. */
  connectHost?: string
  connectPort?: number
  /** Hostname sent in the handshake packet (usually the public SRV name). */
  handshakeHost?: string
}

/**
 * Direct Minecraft Java Server List Ping over TCP with full VarInt framing
 * and ping/pong latency measurement.
 */
export async function pingMinecraftServerTcp(
  host: string,
  port = 25565,
  options: TcpPingOptions = {},
): Promise<ServerStatus> {
  const timeout = options.timeout ?? 5000
  const protocol = options.protocol ?? MC_PROTOCOL_1_21_1
  const connectHost = options.connectHost ?? host
  const connectPort = options.connectPort ?? port
  const handshakeHost = options.handshakeHost ?? parseHostPort(host, port).host
  const connectStarted = Date.now()

  return new Promise((resolve) => {
    const socket = connect({ host: connectHost, port: connectPort })
    let buf = Buffer.alloc(0)
    let settled = false
    let phase: 'status' | 'pong' = 'status'
    let statusJson: StatusJson | null = null
    let pingSentAt = 0

    const done = (status: ServerStatus) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      socket.destroy()
      resolve(status)
    }

    const timer = setTimeout(() => {
      if (statusJson) {
        done(statusFromJson(statusJson, Math.max(0, Date.now() - connectStarted)))
        return
      }
      done(offlineStatus('timeout'))
    }, timeout)

    socket.on('connect', () => {
      const portBuf = Buffer.alloc(2)
      portBuf.writeUInt16BE(connectPort)
      const handshake = packet(
        0x00,
        Buffer.concat([
          writeVarInt(protocol),
          writeString(handshakeHost),
          portBuf,
          writeVarInt(1), // next state: status
        ]),
      )
      const statusReq = packet(0x00, Buffer.alloc(0))
      socket.write(Buffer.concat([handshake, statusReq]))
    })

    socket.on('data', (chunk) => {
      buf = Buffer.concat([buf, chunk])
      try {
        while (buf.length > 0) {
          let len: { value: number; size: number }
          try {
            len = readVarInt(buf, 0)
          } catch (err) {
            if (isTruncated(err)) return
            throw err
          }
          if (buf.length < len.size + len.value) return

          const packetBuf = buf.subarray(len.size, len.size + len.value)
          buf = buf.subarray(len.size + len.value)

          const packetId = readVarInt(packetBuf, 0)

          if (phase === 'status') {
            if (packetId.value !== 0x00) {
              done(offlineStatus('unexpected packet'))
              return
            }
            const strLen = readVarInt(packetBuf, packetId.size)
            const jsonStart = packetId.size + strLen.size
            if (jsonStart + strLen.value > packetBuf.length) {
              done(offlineStatus('status JSON truncated'))
              return
            }
            const json = packetBuf.subarray(jsonStart, jsonStart + strLen.value).toString('utf8')
            statusJson = JSON.parse(json) as StatusJson

            const payload = Buffer.alloc(8)
            pingSentAt = Date.now()
            payload.writeBigInt64BE(BigInt(pingSentAt))
            phase = 'pong'
            socket.write(packet(0x01, payload))
            continue
          }

          if (packetId.value === 0x01) {
            const latencyMs = Math.max(0, Date.now() - pingSentAt)
            done(statusFromJson(statusJson!, latencyMs))
            return
          }

          done(statusFromJson(statusJson!, Math.max(0, Date.now() - connectStarted)))
          return
        }
      } catch (err) {
        if (isTruncated(err)) return
        if (statusJson) {
          done(statusFromJson(statusJson, Math.max(0, Date.now() - connectStarted)))
          return
        }
        done(offlineStatus(err instanceof Error ? err.message : String(err)))
      }
    })

    socket.on('error', (err) => {
      if (statusJson) {
        done(statusFromJson(statusJson, Math.max(0, Date.now() - connectStarted)))
        return
      }
      done(offlineStatus(err.message))
    })

    socket.on('close', () => {
      if (settled) return
      if (statusJson) {
        done(statusFromJson(statusJson, Math.max(0, Date.now() - connectStarted)))
        return
      }
      done(offlineStatus('connection closed'))
    })
  })
}

/** Parse mcstatus.io v2 Java status JSON. */
export function parseMcStatusIo(data: unknown): ServerStatus | null {
  if (!data || typeof data !== 'object') return null
  const d = data as {
    online?: boolean
    players?: { online?: number; max?: number }
    version?: { name_clean?: string; name_raw?: string }
    roundTripLatency?: number
    motd?: { clean?: string; raw?: string }
  }
  if (!d.online) return offlineStatus('http: offline')
  return {
    online: true,
    players:
      d.players && typeof d.players.online === 'number' && typeof d.players.max === 'number'
        ? { online: d.players.online, max: d.players.max }
        : undefined,
    version: d.version?.name_clean || d.version?.name_raw,
    latencyMs: typeof d.roundTripLatency === 'number' ? d.roundTripLatency : undefined,
    motd: motdToPlainText(d.motd?.clean ?? d.motd?.raw),
    checkedAt: new Date().toISOString(),
  }
}

/** Parse api.mcsrvstat.us/3 JSON. */
export function parseMcSrvStat(data: unknown): ServerStatus | null {
  if (!data || typeof data !== 'object') return null
  const d = data as {
    online?: boolean
    players?: { online?: number; max?: number }
    version?: string
    motd?: { clean?: string[] }
  }
  if (!d.online) return offlineStatus('http: offline')
  return {
    online: true,
    players:
      d.players && typeof d.players.online === 'number' && typeof d.players.max === 'number'
        ? { online: d.players.online, max: d.players.max }
        : undefined,
    version: typeof d.version === 'string' ? d.version : undefined,
    motd: motdToPlainText(d.motd?.clean?.join(' ')),
    checkedAt: new Date().toISOString(),
  }
}

export async function pingMinecraftServerHttpFallback(
  host: string,
  port = 25565,
  fetchImpl: FetchFn = fetch,
  timeoutMs = 6000,
): Promise<ServerStatus> {
  const parsed = parseHostPort(host, port)
  const target = parsed.port === 25565 ? parsed.host : `${parsed.host}:${parsed.port}`
  const urls = [
    `https://api.mcstatus.io/v2/status/java/${encodeURIComponent(target)}`,
    `https://api.mcsrvstat.us/3/${encodeURIComponent(target)}`,
  ]

  let lastError = 'http fallback failed'
  for (const url of urls) {
    try {
      const res = await fetchImpl(url, {
        signal: AbortSignal.timeout(timeoutMs),
        headers: { Accept: 'application/json' },
      })
      if (!res.ok) {
        lastError = `http ${res.status}`
        continue
      }
      const json: unknown = await res.json()
      const parsedStatus = url.includes('mcstatus.io')
        ? parseMcStatusIo(json)
        : parseMcSrvStat(json)
      if (parsedStatus) return parsedStatus
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err)
    }
  }
  return offlineStatus(lastError)
}

export interface PingMinecraftOptions {
  timeout?: number
  resolveSrv?: ResolveSrvFn
  fetchImpl?: FetchFn
  skipHttpFallback?: boolean
}

/**
 * Full status check: DNS SRV + TCP SLP, then HTTP APIs if TCP fails
 * (firewall / ISP blocking 25565, etc.).
 */
export async function pingMinecraftServer(
  host: string,
  port = 25565,
  timeoutOrOptions: number | PingMinecraftOptions = 5000,
): Promise<ServerStatus> {
  const options: PingMinecraftOptions =
    typeof timeoutOrOptions === 'number' ? { timeout: timeoutOrOptions } : timeoutOrOptions
  const timeout = options.timeout ?? 5000
  const parsed = parseHostPort(host, port)

  try {
    const endpoint = await resolveMinecraftAddress(host, port, options.resolveSrv)
    const tcp = await pingMinecraftServerTcp(parsed.host, parsed.port, {
      timeout,
      connectHost: endpoint.host,
      connectPort: endpoint.port,
      handshakeHost: parsed.host,
    })
    if (tcp.online) return tcp
    if (options.skipHttpFallback) return tcp

    const http = await pingMinecraftServerHttpFallback(
      parsed.host,
      parsed.port,
      options.fetchImpl,
    )
    return http.online ? http : { ...tcp, error: tcp.error || http.error }
  } catch (err) {
    if (options.skipHttpFallback) {
      return offlineStatus(err instanceof Error ? err.message : String(err))
    }
    try {
      return await pingMinecraftServerHttpFallback(
        parsed.host,
        parsed.port,
        options.fetchImpl,
      )
    } catch (httpErr) {
      return offlineStatus(httpErr instanceof Error ? httpErr.message : String(httpErr))
    }
  }
}
