/**
 * Pure builders for Discord Rich Presence (no Electron / discord-rpc imports, unit-testable).
 */

export interface DiscordButton {
  label: string
  url: string
}

/** Discord limits: at most 2 buttons, label up to 32 UTF-8 bytes, http(s) URL up to 512 bytes. */
export const MAX_BUTTONS = 2
export const MAX_BUTTON_LABEL_BYTES = 32

export const DISCORD_SERVER_URL = 'https://discord.gg/V3EeEhxYqg'

/** Default buttons: «Присоединиться» (official Discord server) first, «Скачать лаунчер» second. */
export const DEFAULT_DISCORD_BUTTONS: readonly DiscordButton[] = [
  { label: 'Присоединиться', url: DISCORD_SERVER_URL },
  { label: 'Скачать лаунчер', url: 'https://mc-asi.online' },
]

const utf8Bytes = (s: string) => new TextEncoder().encode(s).length

function isHttpUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'http:' || u.protocol === 'https:'
  } catch {
    return false
  }
}

/** Keep only buttons Discord will accept, at most 2. */
export function sanitizeButtons(buttons: readonly DiscordButton[] | undefined): DiscordButton[] {
  return (buttons ?? [])
    .filter(
      (b) =>
        typeof b?.label === 'string' &&
        typeof b?.url === 'string' &&
        b.label.trim().length > 0 &&
        utf8Bytes(b.label) <= MAX_BUTTON_LABEL_BYTES &&
        isHttpUrl(b.url),
    )
    .slice(0, MAX_BUTTONS)
    .map((b) => ({ label: b.label, url: b.url }))
}

export type PresenceState = 'launcher' | 'game'

export interface ActivityPayload {
  details: string
  state: string
  startTimestamp: number
  largeImageKey: string
  largeImageText: string
  buttons?: DiscordButton[]
}

/**
 * Rich Presence activity. `players` is the server-status line (falls back to «MC-Ikaria»).
 * Buttons come from the manifest; if it has none usable, the defaults are used.
 */
export function buildActivityPayload(
  manifest: { discord?: { buttons?: DiscordButton[] } },
  players: string | null | undefined,
  state: PresenceState,
  now: number = Date.now(),
): ActivityPayload {
  const fromManifest = sanitizeButtons(manifest.discord?.buttons)
  const buttons = fromManifest.length ? fromManifest : sanitizeButtons(DEFAULT_DISCORD_BUTTONS)
  return {
    details: state === 'game' ? 'Играет на сервере' : 'В лаунчере',
    state: players ?? 'MC-Ikaria',
    startTimestamp: now,
    largeImageKey: 'ikaria',
    largeImageText: 'MC-Ikaria',
    buttons: buttons.length ? buttons : undefined,
  }
}

/**
 * A remote/bundled manifest may omit `discord.buttons` (e.g. the published launcher.json has not
 * been updated yet). Keep the fallback buttons so they are not wiped.
 */
export function preserveDiscordButtons<
  T extends { discord?: { applicationId?: string; buttons?: DiscordButton[] } },
>(manifest: T, fallback: readonly DiscordButton[] = DEFAULT_DISCORD_BUTTONS): T {
  if (manifest.discord?.buttons?.length) return manifest
  return {
    ...manifest,
    discord: { ...manifest.discord, buttons: fallback.map((b) => ({ ...b })) },
  }
}
