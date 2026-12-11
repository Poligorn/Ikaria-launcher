import type { LauncherSettings } from '@shared/types'
import { MIN_MEMORY_GB } from '@shared/types'
import { useMemo, useState } from 'react'

interface Props {
  settings: LauncherSettings
  gamePath: string
  onChange: (patch: Partial<LauncherSettings>) => void
  onChooseFolder: () => void
  onRepair: () => void
  onCopyDiagnostics: () => void
  onDone: () => void
}

export function SettingsPage({
  settings,
  gamePath,
  onChange,
  onChooseFolder,
  onRepair,
  onCopyDiagnostics,
  onDone,
}: Props) {
  const [copied, setCopied] = useState(false)
  const fill = useMemo(() => {
    const min = MIN_MEMORY_GB
    const max = 16
    return `${((settings.memoryGb - min) / (max - min)) * 100}%`
  }, [settings.memoryGb])

  return (
    <div className="settings-wrap">
      <div className="settings-panel">
        <h2>Настройки</h2>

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
              onChange={(e) => onChange({ packChannel: e.target.value as 'stable' | 'dev' })}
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

          <div className="toggle-row">
            <div>
              <strong>Показывать статус в Discord</strong>
              <p>Молчит, если Discord не запущен или Application ID пуст</p>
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

          <div className="field" style={{ marginTop: 10 }}>
            <div className="field-label-row">
              <label htmlFor="discordAppId">Discord Application ID</label>
            </div>
            <input
              id="discordAppId"
              value={settings.discordApplicationId ?? ''}
              placeholder="из Discord Developer Portal"
              onChange={(e) => onChange({ discordApplicationId: e.target.value })}
            />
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
    </div>
  )
}
