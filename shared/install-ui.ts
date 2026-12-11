import type { SyncProgress } from './types'

/**
 * Home/Install screen title from sync progress.
 * Keep real download/install copy unchanged; verification and launch are separate.
 */
export function installScreenTitle(progress: Pick<SyncProgress, 'phase' | 'label'>): string {
  if (progress.phase === 'error') return 'Что-то пошло не так'
  if (progress.phase === 'verify') return 'Проверка сборки'
  if (progress.phase === 'launch' || progress.phase === 'running') return 'Запускаем игру'
  // Existing download/install statuses (do not rename)
  if (/обнов/i.test(progress.label)) return 'Обновляем сборку'
  if (/скачив/i.test(progress.label)) return 'Устанавливаем сборку'
  if (/устанавлив/i.test(progress.label)) return 'Устанавливаем сборку'
  if (progress.phase === 'pack') return 'Обновляем сборку'
  return 'Устанавливаем сборку'
}

export function installScreenLead(progress: Pick<SyncProgress, 'phase' | 'error'>): string {
  if (progress.phase === 'error') return progress.error || 'Ошибка установки'
  if (progress.phase === 'verify') return 'Сверяем файлы на диске — скачивание не нужно'
  if (progress.phase === 'launch' || progress.phase === 'running') {
    return 'Почти готово, запускаем Minecraft'
  }
  return 'Один раз, дальше запуск в один клик'
}

/** Map packwiz sync kind → SyncPhase for the install UI. */
export function packProgressPhase(
  kind: 'verify' | 'download' | 'done' | undefined,
): 'verify' | 'pack' {
  return kind === 'verify' ? 'verify' : 'pack'
}
