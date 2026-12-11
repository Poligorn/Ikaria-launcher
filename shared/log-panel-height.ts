/** Resizable «Журнал» panel: limits, clamping and safe (de)serialisation. */

export const LOG_PANEL_MIN_HEIGHT = 110
export const LOG_PANEL_MAX_HEIGHT = 520
/** Never taller than this share of the window so the play card stays visible. */
export const LOG_PANEL_MAX_VIEWPORT_RATIO = 0.55
export const LOG_PANEL_STORAGE_KEY = 'ikaria.logPanelHeight'

export function logPanelMaxHeight(viewportHeight: number): number {
  const byViewport = Math.floor(viewportHeight * LOG_PANEL_MAX_VIEWPORT_RATIO)
  return Math.max(LOG_PANEL_MIN_HEIGHT, Math.min(LOG_PANEL_MAX_HEIGHT, byViewport))
}

export function clampLogPanelHeight(height: number, viewportHeight: number): number {
  if (!Number.isFinite(height)) return LOG_PANEL_MIN_HEIGHT
  return Math.round(Math.min(logPanelMaxHeight(viewportHeight), Math.max(LOG_PANEL_MIN_HEIGHT, height)))
}

/** Parse a stored value; null (= automatic height) for anything invalid. */
export function parseStoredLogPanelHeight(raw: string | null | undefined): number | null {
  if (raw == null || raw.trim() === '') return null
  const n = Number(raw)
  if (!Number.isFinite(n) || n <= 0) return null
  return Math.round(n)
}
