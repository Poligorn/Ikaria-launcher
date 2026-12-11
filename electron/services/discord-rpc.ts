import RPC from 'discord-rpc'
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

  const buttons = (manifest.discord?.buttons ?? [])
    .filter((b) => b.label && b.url)
    .slice(0, 2)
    .map((b) => ({ label: b.label, url: b.url }))

  const players =
    status?.online && status.players
      ? `Онлайн ${status.players.online}/${status.players.max}`
      : undefined

  try {
    await c.setActivity({
      details: state === 'game' ? 'Играет на сервере Икария' : 'В лаунчере',
      state: players ?? 'MC-Ikaria',
      startTimestamp: Date.now(),
      largeImageKey: 'ikaria',
      largeImageText: 'MC-Ikaria',
      buttons: buttons.length ? buttons : undefined,
    })
  } catch {
    /* no-op */
  }
}
