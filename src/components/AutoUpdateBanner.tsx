import type { AutoUpdateState } from '@shared/types'

interface Props {
  state: AutoUpdateState
  onDownload: () => void
  onInstall: () => void
  onOpenUrl: (url: string) => void
}

/** Баннер автообновления (Windows/Linux). Ничего не показывает, пока обновления нет. */
export function AutoUpdateBanner({ state, onDownload, onInstall, onOpenUrl }: Props) {
  const v = state.version ? ` ${state.version}` : ''
  const manualBtn = state.fallbackUrl ? (
    <button
      type="button"
      className="ghost-btn inline"
      onClick={() => onOpenUrl(state.fallbackUrl!)}
    >
      Скачать вручную
    </button>
  ) : null
  const mirrorBtn = state.mirrorFallbackUrl ? (
    <button
      type="button"
      className="ghost-btn inline"
      onClick={() => onOpenUrl(state.mirrorFallbackUrl!)}
    >
      Скачать с зеркала
    </button>
  ) : null

  switch (state.status) {
    case 'available':
      if (state.mode === 'manual') {
        return (
          <div className="update-banner" role="status">
            <span>
              Доступна новая версия лаунчера{v}. Portable-версия обновляется вручную: скачайте новый .exe.
            </span>
            {manualBtn}
            {mirrorBtn}
          </div>
        )
      }
      return (
        <div className="update-banner" role="status">
          <span>Доступна новая версия лаунчера{v}</span>
          <button type="button" className="ghost-btn inline" onClick={onDownload}>
            Скачать обновление
          </button>
          {mirrorBtn}
        </div>
      )
    case 'downloading':
      return (
        <div className="update-banner" role="status">
          <span>
            Загрузка обновления{v}… {Math.round(state.percent ?? 0)}%
          </span>
          <progress className="update-progress" max={100} value={state.percent ?? 0} />
        </div>
      )
    case 'downloaded':
      return (
        <div className="update-banner" role="status">
          <span>Обновление{v} загружено. Лаунчер перезапустится для установки.</span>
          <button type="button" className="ghost-btn inline" onClick={onInstall}>
            Установить и перезапустить
          </button>
        </div>
      )
    case 'error':
      return (
        <div className="update-banner update-banner-error" role="alert">
          <span>{state.message ?? 'Не удалось обновить лаунчер. Скачайте новую версию вручную.'}</span>
          {manualBtn}
          {mirrorBtn}
        </div>
      )
    default:
      return null
  }
}
