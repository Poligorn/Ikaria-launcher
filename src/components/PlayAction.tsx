import type { PackUpdateInfo } from '@shared/packwiz'
import type { SyncProgress } from '@shared/types'
import { inlineProgressView } from '@shared/install-ui'
import {
  playButtonHelper,
  playButtonLabel,
  playButtonState,
} from '@shared/play-button'

interface Props {
  packVersion?: string
  packUpdate?: PackUpdateInfo | null
  /** A play / repair pipeline is running. */
  busy: boolean
  progress: SyncProgress
  error: string | null
  onPlay: () => void
  onCancel: () => void
}

/**
 * Main button of the play card with inline install progress (no separate install screen):
 * idle   → [Скачать | Играть | Скачать и обновить] + helper line
 * busy   → muted button «Загрузка…» with spinner and «×» (cancel), a thin progress track
 *          and one status row (stage · detail on the left, percent on the right)
 * error  → the button is active again (retry) and the message is shown below.
 */
export function PlayAction({ packVersion, packUpdate, busy, progress, error, onPlay, onCancel }: Props) {
  const view = inlineProgressView(progress, busy)
  const buttonState = playButtonState(packVersion, packUpdate)
  const hasPackUpdate = buttonState === 'update'

  if (view.active) {
    return (
      <div className="play-action is-busy" data-testid="play-action-busy">
        <div className="play-btn-wrap">
          <button type="button" className="bevel-btn is-busy" disabled aria-busy="true">
            <span className="spinner" aria-hidden />
            {view.buttonLabel}
          </button>
          {view.cancellable && (
            <button
              type="button"
              className="play-cancel"
              title="Отменить"
              aria-label="Отменить"
              onClick={onCancel}
            >
              ×
            </button>
          )}
        </div>
        <div
          className="inline-progress"
          role="progressbar"
          aria-label="Прогресс установки"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={view.percent}
        >
          <div className="inline-progress-track">
            <div className="inline-progress-fill" style={{ width: `${view.percent}%` }} />
          </div>
          <div className="inline-progress-meta">
            <span className="inline-progress-status" title={view.status}>
              {view.status}
            </span>
            <span className="inline-progress-pct">{view.percent}%</span>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="play-action" data-testid="play-action">
      <div className="play-btn-wrap">
        <button type="button" className="bevel-btn" data-state={buttonState} onClick={onPlay}>
          {playButtonLabel(buttonState)}
        </button>
      </div>
      <p className={`helper ${hasPackUpdate ? 'helper-update' : ''}`}>
        {playButtonHelper(buttonState, packUpdate)}
      </p>
      {(error || progress.phase === 'error') && (
        <div className="error-box" role="alert">
          {error ?? progress.error}
        </div>
      )}
    </div>
  )
}
