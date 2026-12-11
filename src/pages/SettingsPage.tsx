import type { LauncherSettings } from '@shared/types'
import { MIN_MEMORY_GB } from '@shared/types'
import { useState } from 'react'

interface Props {
  settings: LauncherSettings
  onChange: (patch: Partial<LauncherSettings>) => void
  onRepair: () => void
  onCopyDiagnostics: () => void
}

export function SettingsPage({ settings, onChange, onRepair, onCopyDiagnostics }: Props) {
  const [copied, setCopied] = useState(false)

  return (
    <section className="panel">
      <h2>Настройки</h2>
      <p className="lead">Память, канал сборки, Discord RPC и диагностика для поддержки.</p>

      <div className="field">
        <label htmlFor="memory">Оперативная память (ГБ), минимум {MIN_MEMORY_GB}</label>
        <input
          id="memory"
          type="number"
          min={MIN_MEMORY_GB}
          max={32}
          value={settings.memoryGb}
          onChange={(e) => onChange({ memoryGb: Number(e.target.value) })}
        />
      </div>

      <div className="field">
        <label htmlFor="channel">Канал сборки</label>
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

      <div className="toggle-row">
        <div>
          <strong>Разрешить свои моды</strong>
          <p>Не удалять лишние .jar из mods/</p>
        </div>
        <button
          type="button"
          className={`switch ${settings.allowCustomMods ? 'on' : ''}`}
          onClick={() => onChange({ allowCustomMods: !settings.allowCustomMods })}
          aria-label="Свои моды"
        >
          <span />
        </button>
      </div>

      <div className="field" style={{ marginTop: 18 }}>
        <label htmlFor="discordAppId">Discord Application ID (необязательно)</label>
        <input
          id="discordAppId"
          value={settings.discordApplicationId ?? ''}
          placeholder="из Discord Developer Portal"
          onChange={(e) => onChange({ discordApplicationId: e.target.value })}
        />
      </div>

      <div className="modal-actions" style={{ justifyContent: 'flex-start', marginTop: 20 }}>
        <button className="ghost-btn" onClick={onRepair}>
          Починить сборку
        </button>
        <button
          className="ghost-btn"
          onClick={() => {
            onCopyDiagnostics()
            setCopied(true)
            window.setTimeout(() => setCopied(false), 2000)
          }}
        >
          {copied ? 'Скопировано' : 'Скопировать отчёт'}
        </button>
      </div>

      <p className="lead" style={{ marginTop: 28, fontSize: 12 }}>
        Основано на библиотеках X Minecraft Launcher (@xmcl/*, MIT). Не является официальным продуктом
        Mojang / Microsoft.
      </p>
    </section>
  )
}
