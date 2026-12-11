import type { LauncherSettings } from '@shared/types'
import { MIN_MEMORY_GB } from '@shared/types'
import { DEV_CHANNEL_WARNING, channelChangeAction } from '@shared/settings'
import { useMemo, useState } from 'react'

interface Props {
  settings: LauncherSettings
  gamePath: string
  launcherVersion: string
  onChange: (patch: Partial<LauncherSettings>) => void
  onChooseFolder: () => void
  onRepair: () => void
  onCopyDiagnostics: () => void
  onDone: () => void
}

export function SettingsPage({
  settings,
  gamePath,
  launcherVersion,
  onChange,
  onChooseFolder,
  onRepair,
  onCopyDiagnostics,
  onDone,
}: Props) {
  const [copied, setCopied] = useState(false)
  const [devWarningOpen, setDevWarningOpen] = useState(false)
  const fill = useMemo(() => {
    const min = MIN_MEMORY_GB
    const max = 16
    return `${((settings.memoryGb - min) / (max - min)) * 100}%`
  }, [settings.memoryGb])

  return (
    <div className="settings-wrap">
      <div className="settings-panel">
        <div className="settings-head">
          <h2>Настройки</h2>
          <span className="settings-version" title="Версия лаунчера">
            Ikaria Launcher v{launcherVersion}
          </span>
        </div>

        <div className="settings-body">
          <div className="field">
            <div className="field-label-row">
              <span>Память для игры</span>
              <strong>{settings.memoryGb} ГБ</strong>
            </div>
            <input
              className="slider"
              style={{ ['--slider-fill' as string]: fill }}
              type="range"
              min={MIN_MEMORY_GB}
              max={16}
              step={1}
              value={settings.memoryGb}
              onChange={(e) => onChange({ memoryGb: Number(e.target.value) })}
            />
            <div className="field-hint">Рекомендуем 6–8 ГБ</div>
          </div>

          <div className="field">
            <div className="field-label-row">
              <span>Папка игры</span>
            </div>
            <div className="path-row">
              <input readOnly value={gamePath} title={gamePath} />
              <button type="button" className="ghost-btn inline" onClick={onChooseFolder}>
                Изменить
              </button>
            </div>
          </div>

          <div className="field">
            <div className="field-label-row">
              <label htmlFor="channel">Канал сборки</label>
            </div>
            <select
              id="channel"
              value={settings.packChannel}
              onChange={(e) => {
                const next = e.target.value as 'stable' | 'dev'
                const action = channelChangeAction(settings.packChannel, next)
                if (action === 'apply') onChange({ packChannel: next })
                // 'confirm': the select stays controlled by settings, so the value
                // only changes after the user accepts the warning.
                if (action === 'confirm') setDevWarningOpen(true)
              }}
            >
              <option value="stable">Stable (main)</option>
              <option value="dev">Тестовые сборки (dev)</option>
            </select>
          </div>

          <div className="toggle-row">
            <div>
              <strong>Сразу заходить на сервер</strong>
              <p>--quickPlayMultiplayer mc-asi.online</p>
            </div>
            <button
              type="button"
              className={`switch ${settings.quickPlay ? 'on' : ''}`}
              onClick={() => onChange({ quickPlay: !settings.quickPlay })}
              aria-label="Сразу заходить на сервер"
            >
              <span />
            </button>
          </div>

          <h3 className="settings-section-title">Производительность</h3>
          <div className="toggle-row" data-testid="low-end-toggle">
            <div>
              <strong>Режим для слабых ПК</strong>
              <p>
                Отключает клиентские моды (интерфейс, шейдеры, украшения), кроме Sodium и нужных
                зависимостей, и ставит минимальные настройки Sodium. При выключении всё
                возвращается как было
              </p>
            </div>
            <button
              type="button"
              className={`switch ${settings.lowEndMode ? 'on' : ''}`}
              onClick={() => onChange({ lowEndMode: !settings.lowEndMode })}
              aria-label="Режим для слабых ПК"
              aria-pressed={settings.lowEndMode}
            >
              <span />
            </button>
          </div>

          <h3 className="settings-section-title">Интеграции</h3>
          <div className="toggle-row">
            <div>
              <strong>Показывать статус в Discord</strong>
              <p>Покажем, что вы в лаунчере или на сервере. Если Discord не запущен, ничего не произойдёт</p>
            </div>
            <button
              type="button"
              className={`switch ${settings.discordRpc ? 'on' : ''}`}
              onClick={() => onChange({ discordRpc: !settings.discordRpc })}
              aria-label="Discord RPC"
            >
              <span />
            </button>
          </div>

          <div className="modal-actions" style={{ justifyContent: 'flex-start' }}>
            <button type="button" className="ghost-btn inline" onClick={onRepair}>
              Починить сборку
            </button>
            <button
              type="button"
              className="ghost-btn inline"
              onClick={() => {
                onCopyDiagnostics()
                setCopied(true)
                window.setTimeout(() => setCopied(false), 2000)
              }}
            >
              {copied ? 'Скопировано' : 'Скопировать отчёт'}
            </button>
          </div>
        </div>

        <div className="settings-actions">
          <button type="button" className="bevel-btn" onClick={onDone}>
            Готово
          </button>
        </div>
      </div>
      {devWarningOpen && (
        <div className="modal-backdrop" onClick={() => setDevWarningOpen(false)}>
          <div
            className="modal"
            role="alertdialog"
            aria-modal="true"
            aria-labelledby="dev-warning-title"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 id="dev-warning-title">Тестовые сборки</h3>
            <p>{DEV_CHANNEL_WARNING}</p>
            <div className="modal-actions">
              <button type="button" className="ghost-btn inline" onClick={() => setDevWarningOpen(false)}>
                Отмена
              </button>
              <button
                type="button"
                className="bevel-btn"
                style={{ width: 'auto' }}
                onClick={() => {
                  setDevWarningOpen(false)
                  onChange({ packChannel: 'dev' })
                }}
              >
                Понятно, продолжить
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
