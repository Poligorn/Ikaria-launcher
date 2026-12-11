import { useCallback, useEffect, useState } from 'react'
import {
  INSTALL_SIZE_ESTIMATE_LABEL,
  formatBytesRu,
  freeSpaceLevel,
} from '@shared/play-button'

interface InstallInfo {
  gameRoot: string
  freeBytes: number | null
  installed: boolean
}

interface Props {
  onClose: () => void
  /** Folder was changed via the system dialog: let the app refresh its state. */
  onFolderChanged: () => Promise<void> | void
  /** User confirmed the location: start the install. */
  onConfirm: () => void
}

/** First install: confirm/choose the game folder, see the size estimate and free space. */
export function InstallPathModal({ onClose, onFolderChanged, onConfirm }: Props) {
  const [info, setInfo] = useState<InstallInfo | null>(null)
  const [choosing, setChoosing] = useState(false)

  const load = useCallback(async () => {
    try {
      setInfo(await window.ikaria.getInstallInfo())
    } catch {
      setInfo(null)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  async function choose() {
    setChoosing(true)
    try {
      const path = await window.ikaria.chooseGameFolder()
      if (path) {
        await onFolderChanged()
        await load()
      }
    } finally {
      setChoosing(false)
    }
  }

  const level = freeSpaceLevel(info?.freeBytes)

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal install-path-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="install-path-title"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id="install-path-title">Установка сборки</h3>
        <p>Выберите, куда скачать игру. Папку можно поменять позже в настройках.</p>

        <div className="field">
          <div className="field-label-row">
            <span>Папка установки</span>
          </div>
          <div className="path-row">
            <input readOnly value={info?.gameRoot ?? '…'} title={info?.gameRoot} />
            <button
              type="button"
              className="ghost-btn inline"
              disabled={choosing}
              onClick={() => void choose()}
            >
              Выбрать папку
            </button>
          </div>
        </div>

        <ul className="install-facts">
          <li>{INSTALL_SIZE_ESTIMATE_LABEL}</li>
          <li className={level === 'low' ? 'install-fact-warn' : undefined}>
            Свободно на диске: {info?.freeBytes != null ? formatBytesRu(info.freeBytes) : 'не удалось определить'}
            {level === 'low' && ' — может не хватить места'}
          </li>
          {info?.installed && <li>В этой папке уже есть сборка: проверим и докачаем только нужное</li>}
        </ul>

        <div className="modal-actions">
          <button type="button" className="ghost-btn inline" onClick={onClose}>
            Отмена
          </button>
          <button type="button" className="bevel-btn inline" disabled={!info || choosing} onClick={onConfirm}>
            Скачать
          </button>
        </div>
      </div>
    </div>
  )
}
