import type { SyncProgress } from '@shared/types'
import { installScreenLead, installScreenTitle } from '@shared/install-ui'

interface Props {
  progress: SyncProgress
  installing: boolean
  onBack: () => void
  onCancel: () => void
}

export function InstallPage({ progress, installing, onBack, onCancel }: Props) {
  const percent =
    progress.percent ??
    (progress.total > 0 ? Math.round((progress.current / progress.total) * 100) : 0)
  const title = installScreenTitle(progress)
  const lead = installScreenLead(progress)
  const stageText =
    progress.detail ||
    (progress.total > 0 ? `${progress.current} из ${progress.total}` : 'Подготовка…')

  return (
    <div className="install-view">
      <button type="button" className="back-link" onClick={onBack}>
        ← Назад
      </button>
      <img
        className="install-logo pixel"
        src="./ui/logo-aeronautics-ikaria.png"
        alt="Aeronautics Ikaria"
      />
      <div className="install-panel">
        <h2>{title}</h2>
        <p className="lead">{lead}</p>
        <div className="seg-track" aria-hidden>
          <div className="seg-fill" style={{ width: `${Math.max(0, Math.min(100, percent))}%` }} />
        </div>
        <div className="install-meta">
          <span>{stageText}</span>
          <span className="pct">{Math.max(0, Math.min(100, percent))}%</span>
        </div>
        {progress.error && <div className="error-box">{progress.error}</div>}
        <button type="button" className="text-btn" onClick={onCancel} disabled={!installing}>
          {installing ? 'Отмена' : 'Закрыть'}
        </button>
      </div>
    </div>
  )
}
