import { useState } from 'react'
import { NICKNAME_RE } from '@shared/types'

interface Props {
  initialNickname: string
  onClose: () => void
  onOffline: (nickname: string) => Promise<void>
  onElyby: (username: string, password: string) => Promise<void>
}

export function AccountModal({ initialNickname, onClose, onOffline, onElyby }: Props) {
  const [mode, setMode] = useState<'offline' | 'elyby'>('offline')
  const [nickname, setNickname] = useState(initialNickname)
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit() {
    setError(null)
    setBusy(true)
    try {
      if (mode === 'offline') {
        if (!NICKNAME_RE.test(nickname)) {
          throw new Error('Ник: 3–16 символов, латиница, цифры и _')
        }
        await onOffline(nickname)
      } else {
        await onElyby(username, password)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Аккаунт</h3>
        <p>
          Основной способ — оффлайн-ник для NeoLogin. Ely.by — по желанию, для своего скина. Вход через
          Microsoft не поддерживается: сервер работает на собственной авторизации NeoLogin.
        </p>

        <div className="modal-actions" style={{ justifyContent: 'flex-start' }}>
          <button type="button" className="ghost-btn inline" onClick={() => setMode('offline')}>
            Оффлайн-ник
          </button>
          <button type="button" className="ghost-btn inline" onClick={() => setMode('elyby')}>
            Ely.by
          </button>
        </div>

        {mode === 'offline' ? (
          <div className="field" style={{ marginTop: 12 }}>
            <div className="field-label-row">
              <label htmlFor="nick">Игровой ник</label>
            </div>
            <input
              id="nick"
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              placeholder="Steve"
              maxLength={16}
            />
          </div>
        ) : (
          <>
            <div className="field" style={{ marginTop: 12 }}>
              <div className="field-label-row">
                <label htmlFor="ely-user">Ely.by логин / email</label>
              </div>
              <input id="ely-user" value={username} onChange={(e) => setUsername(e.target.value)} />
            </div>
            <div className="field">
              <div className="field-label-row">
                <label htmlFor="ely-pass">Пароль</label>
              </div>
              <input
                id="ely-pass"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
          </>
        )}

        {error && <div className="error-box">{error}</div>}

        <div className="modal-actions">
          <button type="button" className="ghost-btn inline" onClick={onClose} disabled={busy}>
            Отмена
          </button>
          <button type="button" className="bevel-btn" style={{ width: 'auto' }} disabled={busy} onClick={() => void submit()}>
            {busy ? '…' : 'Сохранить'}
          </button>
        </div>
      </div>
    </div>
  )
}
