import type { SyncProgress } from './types'

/**
 * Home/Install screen title from sync progress.
 * «Устанавливаем сборку» is shown only while something is really being
 * downloaded or installed; preparation/check steps before the pack
 * verification show «Проверка сборки».
 */
export function installScreenTitle(progress: Pick<SyncProgress, 'phase' | 'label'>): string {
  if (progress.phase === 'error') return 'Что-то пошло не так'
  if (progress.phase === 'verify') return 'Проверка сборки'
  if (progress.phase === 'launch' || progress.phase === 'running') return 'Запускаем игру'
  // Existing download/install statuses (do not rename)
  if (/обнов/i.test(progress.label)) return 'Обновляем сборку'
  if (/скачив/i.test(progress.label)) return 'Устанавливаем сборку'
  if (/устанавлив/i.test(progress.label)) return 'Устанавливаем сборку'
  if (progress.phase === 'pack') {
    // Pack sync finished without downloads ("Сборка актуальна").
    if (/актуальн/i.test(progress.label)) return 'Проверка сборки'
    return 'Обновляем сборку'
  }
  // manifest / java / minecraft / neoforge steps that only check what is
  // already on disk ("Готовим…", "Проверяем Java 21…", "Готовим Minecraft…").
  if (isPreparationPhase(progress.phase)) return 'Проверка сборки'
  return 'Устанавливаем сборку'
}

function isPreparationPhase(phase: SyncProgress['phase']): boolean {
  return phase === 'manifest' || phase === 'java' || phase === 'minecraft' || phase === 'neoforge'
}

export function installScreenLead(
  progress: Pick<SyncProgress, 'phase' | 'error'> & Partial<Pick<SyncProgress, 'label'>>,
): string {
  if (progress.phase === 'error') return progress.error || 'Ошибка установки'
  if (progress.phase === 'verify') return 'Сверяем файлы на диске — скачивание не нужно'
  if (progress.phase === 'launch' || progress.phase === 'running') {
    return 'Почти готово, запускаем Minecraft'
  }
  const label = progress.label ?? ''
  const downloading = /скачив|устанавлив|обнов/i.test(label)
  if (!downloading && progress.phase === 'pack' && /актуальн/i.test(label)) {
    return 'Сверяем файлы на диске — скачивание не нужно'
  }
  if (!downloading && isPreparationPhase(progress.phase)) {
    return 'Сверяем файлы на диске — скачивание не нужно'
  }
  return 'Один раз, дальше запуск в один клик'
}

/** Map packwiz sync kind → SyncPhase for the install UI. */
export function packProgressPhase(
  kind: 'verify' | 'download' | 'done' | undefined,
): 'verify' | 'pack' {
  return kind === 'verify' ? 'verify' : 'pack'
}
