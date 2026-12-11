import { DEFAULT_SETTINGS, type LauncherSettings } from './types'

/** Merge stored settings over defaults and repair invalid values (old/hand-edited settings.json). */
export function normalizeSettings(raw: Partial<LauncherSettings> | null | undefined): LauncherSettings {
  const merged: LauncherSettings = { ...DEFAULT_SETTINGS, ...(raw ?? {}) }
  if (merged.packChannel !== 'stable' && merged.packChannel !== 'dev') {
    merged.packChannel = DEFAULT_SETTINGS.packChannel
  }
  merged.lowEndMode = merged.lowEndMode === true
  return merged
}

export const DEV_CHANNEL_WARNING =
  'Это тестовая серия сборок, она не совместима с сервером. С этой сборкой вы не сможете зайти на сервер Икария. Продолжить?'

/**
 * What to do when the user picks a build channel:
 * - 'noop'    — same channel;
 * - 'apply'   — switch immediately (main/stable);
 * - 'confirm' — dev: show the warning modal first, every single time.
 */
export function channelChangeAction(
  current: LauncherSettings['packChannel'],
  next: LauncherSettings['packChannel'],
): 'noop' | 'apply' | 'confirm' {
  if (next === current) return 'noop'
  return next === 'dev' ? 'confirm' : 'apply'
}
