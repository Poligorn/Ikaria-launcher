import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_DISCORD_BUTTONS,
  DISCORD_SERVER_URL,
  buildActivityPayload,
  preserveDiscordButtons,
  sanitizeButtons,
} from '../shared/discord-presence'
import type { LauncherManifest } from '../shared/types'

const bundled = JSON.parse(readFileSync('public/launcher.json', 'utf8')) as LauncherManifest
const bytes = (s: string) => new TextEncoder().encode(s).length

describe('Discord Rich Presence buttons', () => {
  it('bundled launcher.json lists «Присоединиться» → official Discord first, «Скачать лаунчер» second', () => {
    expect(bundled.discord?.applicationId).toBe('1557727891460988948')
    expect(bundled.discord?.buttons).toEqual([
      { label: 'Присоединиться', url: DISCORD_SERVER_URL },
      { label: 'Скачать лаунчер', url: 'https://mc-asi.online' },
    ])
  })

  it('in game: details «Играет на сервере» and the «Присоединиться» button with the Discord URL', () => {
    const a = buildActivityPayload(bundled, '128/200 игроков', 'game', 1000)
    expect(a.details).toBe('Играет на сервере')
    expect(a.state).toBe('128/200 игроков')
    expect(a.buttons?.[0]).toEqual({ label: 'Присоединиться', url: 'https://discord.gg/V3EeEhxYqg' })
    expect(a.buttons).toHaveLength(2)
  })

  it('in the launcher: details «В лаунчере», same buttons', () => {
    const a = buildActivityPayload(bundled, null, 'launcher', 1000)
    expect(a.details).toBe('В лаунчере')
    expect(a.state).toBe('MC-Ikaria')
    expect(a.buttons?.[0].label).toBe('Присоединиться')
  })

  it('falls back to the default buttons when the manifest has none usable', () => {
    for (const m of [{}, { discord: {} }, { discord: { buttons: [] } }, { discord: { buttons: [{ label: '', url: 'x' }] } }]) {
      const a = buildActivityPayload(m, null, 'game')
      expect(a.buttons).toEqual(DEFAULT_DISCORD_BUTTONS)
    }
  })

  it('respects Discord limits: ≤ 2 buttons, label ≤ 32 UTF-8 bytes, http(s) URLs', () => {
    expect(bytes('Присоединиться')).toBe(28)
    const a = buildActivityPayload(bundled, null, 'game')
    expect(a.buttons!.length).toBeLessThanOrEqual(2)
    for (const b of a.buttons!) {
      expect(bytes(b.label)).toBeLessThanOrEqual(32)
      expect(b.url).toMatch(/^https?:\/\//)
    }
    const many = sanitizeButtons([
      { label: 'a', url: 'https://a.test' },
      { label: 'b', url: 'http://b.test' },
      { label: 'c', url: 'https://c.test' },
    ])
    expect(many.map((b) => b.label)).toEqual(['a', 'b'])
    expect(sanitizeButtons([{ label: 'x'.repeat(33), url: 'https://a.test' }])).toEqual([])
    expect(sanitizeButtons([{ label: 'ok', url: 'javascript:alert(1)' }, { label: 'ok', url: 'ftp://a.test' }])).toEqual([])
  })

  it('a remote manifest without discord.buttons keeps the fallback buttons', () => {
    const remote = { discord: { applicationId: '1' } } as { discord?: { applicationId?: string; buttons?: Array<{ label: string; url: string }> } }
    expect(preserveDiscordButtons(remote).discord?.buttons).toEqual(DEFAULT_DISCORD_BUTTONS)
    const custom = { discord: { buttons: [{ label: 'Своя', url: 'https://x.test' }] } }
    expect(preserveDiscordButtons(custom)).toBe(custom)
    const none = {} as typeof remote
    expect(preserveDiscordButtons(none).discord?.buttons).toEqual(DEFAULT_DISCORD_BUTTONS)
  })
})
