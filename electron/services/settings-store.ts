import { readFileSync, writeFileSync, existsSync } from 'node:fs'
import { normalizeSettings } from '../../shared/settings'
import { DEFAULT_SETTINGS, type LauncherSettings } from '../../shared/types'
import { getSettingsPath } from './paths'

export function loadSettings(): LauncherSettings {
  const path = getSettingsPath()
  if (!existsSync(path)) return { ...DEFAULT_SETTINGS }
  try {
    const raw = JSON.parse(readFileSync(path, 'utf8')) as Partial<LauncherSettings>
    return normalizeSettings(raw)
  } catch {
    return { ...DEFAULT_SETTINGS }
  }
}

export function saveSettings(settings: LauncherSettings): void {
  writeFileSync(getSettingsPath(), JSON.stringify(settings, null, 2), 'utf8')
}
