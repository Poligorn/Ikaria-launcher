import type { SyncProgress } from './types'

/** Phases during which the Home play card shows the inline progress instead of the helper text. */
const ACTIVE_PHASES: ReadonlySet<SyncProgress['phase']> = new Set([
  'manifest',
  'java',
  'minecraft',
  'neoforge',
  'verify',
  'pack',
  'launch',
])

/** true while the launcher is preparing / downloading / installing / launching. */
export function isInstallPhase(phase: SyncProgress['phase']): boolean {
  return ACTIVE_PHASES.has(phase)
}

/** «4 из 5 · Моды сборки · 48 / 74» — stage line shown under the progress bar. */
export function stageDetail(
  stageIndex: number,
  totalStages: number,
  stageLabel: string,
  count?: { current: number; total: number },
): string {
  const base = `${stageIndex} из ${totalStages} · ${stageLabel}`
  return count && count.total > 1 ? `${base} · ${count.current} / ${count.total}` : base
}

export type InlineButtonLabel = 'Загрузка…' | 'Установка…' | 'Проверка…' | 'Запуск…'

export interface InlineProgressView {
  /** Show the busy button + progress block. */
  active: boolean
  /** Text inside the muted main button. */
  buttonLabel: InlineButtonLabel
  /** 0–100, integer. */
  percent: number
  /** Left side of the status row. */
  status: string
  /** The «×» next to the button can cancel (not while the game is already starting). */
  cancellable: boolean
}

function clampPercent(p: number): number {
  return Math.max(0, Math.min(100, Math.round(p)))
}

/** What the busy play card shows for a sync-progress event. `busy` = a play/repair pipeline is running. */
export function inlineProgressView(progress: SyncProgress, busy: boolean): InlineProgressView {
  const active = busy || isInstallPhase(progress.phase)
  const percent = clampPercent(
    progress.percent ??
      (progress.total > 0 ? (progress.current / progress.total) * 100 : 0),
  )
  const status =
    progress.detail ||
    (progress.total > 0 ? `${progress.current} из ${progress.total} · ${progress.label}` : 'Подготовка…')
  let buttonLabel: InlineButtonLabel
  if (progress.phase === 'launch' || progress.phase === 'running') buttonLabel = 'Запуск…'
  else if (progress.phase === 'verify') buttonLabel = 'Проверка…'
  else if (/устанавлив/i.test(progress.label)) buttonLabel = 'Установка…'
  else if (/скачив|обнов|чин/i.test(progress.label)) buttonLabel = 'Загрузка…'
  else if (progress.phase === 'manifest' || /проверя|готов|актуальн/i.test(progress.label)) buttonLabel = 'Проверка…'
  else buttonLabel = 'Загрузка…'
  return {
    active,
    buttonLabel,
    percent,
    status,
    cancellable: active && progress.phase !== 'launch' && progress.phase !== 'running',
  }
}

/** Map packwiz sync kind → SyncPhase for the install UI. */
export function packProgressPhase(
  kind: 'verify' | 'download' | 'done' | undefined,
): 'verify' | 'pack' {
  return kind === 'verify' ? 'verify' : 'pack'
}
