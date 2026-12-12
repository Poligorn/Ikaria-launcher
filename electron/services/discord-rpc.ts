import RPC from 'discord-rpc'
import { presenceServerState } from '../../shared/server-status'
import { buildActivityPayload } from '../../shared/discord-presence'
import type { LauncherManifest, ServerStatus } from '../../shared/types'

let client: RPC.Client | null = null
let enabled = false
let appId = ''

export async function setDiscordRpcConfig(options: {
  enabled: boolean
  applicationId?: string
}): Promise<void> {
  const nextId = (options.applicationId ?? '').trim()
  // Reconnect if the application id changed while connected.
  if (client && nextId !== appId) {
    await disconnectDiscord()
  }
  enabled = options.enabled
  appId = nextId
  if (!enabled || !appId) {
    await disconnectDiscord()
  }
}

export async function disconnectDiscord(): Promise<void> {
  if (client) {
    try {
      await client.destroy()
    } catch {
      /* ignore */
    }
    client = null
  }
}

async function ensureClient(): Promise<RPC.Client | null> {
  if (!enabled || !appId) return null
  if (client) return client
  try {
    RPC.register(appId)
    const c = new RPC.Client({ transport: 'ipc' })
    await c.login({ clientId: appId })
    client = c
    return client
  } catch {
    // Discord not running / invalid id → silent no-op
    client = null
    return null
  }
}

export async function setLauncherPresence(
  manifest: LauncherManifest,
  status?: ServerStatus,
  state: 'launcher' | 'game' = 'launcher',
): Promise<void> {
  const c = await ensureClient()
  if (!c) return

  const players = presenceServerState(status)

  try {
    // discord-rpc 4.0.1 forwards `buttons` into the SET_ACTIVITY payload (src/client.js).
    await c.setActivity(buildActivityPayload(manifest, players, state))
  } catch {
    /* no-op */
  }
}
