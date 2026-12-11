import type { PackUpdateInfo } from './packwiz'

/**
 * Main button on the home screen:
 * - 'download' — no pack in the selected game folder yet (no installed.json / packVersion);
 * - 'update'   — installed, but the remote pack version differs;
 * - 'play'     — installed and up to date (or the update check is unavailable/offline).
 */
export type PlayButtonState = 'download' | 'update' | 'play'

export function playButtonState(
  installedPackVersion: string | undefined | null,
  packUpdate: PackUpdateInfo | null | undefined,
): PlayButtonState {
  if (!installedPackVersion) return 'download'
  if (packUpdate?.available && packUpdate.installed) return 'update'
  return 'play'
}

export function playButtonLabel(state: PlayButtonState, busy = false): string {
  if (busy) return 'Готовим…'
  switch (state) {
    case 'download':
      return 'Скачать'
    case 'update':
      return 'Скачать и обновить'
    default:
      return 'Играть'
  }
}

export function playButtonHelper(state: PlayButtonState, packUpdate?: PackUpdateInfo | null): string {
  switch (state) {
    case 'download':
      return 'Выберите папку и установите сборку'
    case 'update':
      return `Доступно обновление сборки: ${packUpdate?.installed ?? '—'} → ${packUpdate?.latest ?? '—'}`
    default:
      return 'Сборка готова, сразу зайдём на сервер'
  }
}

/**
 * Disk usage of a fresh install, measured on a real installation (Dec 2026, pack 0.6.x):
 * Java 21 runtime ≈ 0.5 GB, Minecraft 1.21.1 + NeoForge (libraries, assets) ≈ 1.0 GB,
 * pack mods/configs ≈ 0.3 GB → ≈ 1.8 GB.
 */
export const INSTALL_SIZE_ESTIMATE_BYTES = 1.8 * 1024 ** 3
export const INSTALL_SIZE_ESTIMATE_LABEL =
  'Примерный размер: ~2 ГБ (Java 21 ≈ 0,5 ГБ, Minecraft 1.21.1 и NeoForge ≈ 1 ГБ, моды ≈ 0,3 ГБ)'
/** Keep headroom for downloads (.part files), logs and worlds cache. */
export const INSTALL_RECOMMENDED_FREE_BYTES = 3 * 1024 ** 3

/** «12,3 ГБ» / «850 МБ» (binary units, Russian decimal comma). */
export function formatBytesRu(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '—'
  const gb = bytes / 1024 ** 3
  if (gb >= 1) return `${(Math.round(gb * 10) / 10).toFixed(gb >= 100 ? 0 : 1).replace('.', ',')} ГБ`
  const mb = bytes / 1024 ** 2
  if (mb >= 1) return `${Math.round(mb)} МБ`
  return `${Math.round(bytes / 1024)} КБ`
}

export type FreeSpaceLevel = 'unknown' | 'low' | 'ok'

export function freeSpaceLevel(freeBytes: number | null | undefined): FreeSpaceLevel {
  if (freeBytes == null || !Number.isFinite(freeBytes)) return 'unknown'
  return freeBytes < INSTALL_RECOMMENDED_FREE_BYTES ? 'low' : 'ok'
}
