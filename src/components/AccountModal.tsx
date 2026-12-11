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
          Основной способ — игровой ник для NeoLogin на сервере. Ely.by — по желанию, для своего скина.
        </p>

        <div className="modal-actions" style={{ justifyContent: 'flex-start', marginBottom: 12 }}>
          <button className={`ghost-btn ${mode === 'offline' ? 'active' : ''}`} onClick={() => setMode('offline')}>
            Ник (Offline)
          </button>
          <button className={`ghost-btn ${mode === 'elyby' ? 'active' : ''}`} onClick={() => setMode('elyby')}>
            Ely.by
          </button>
        </div>

        {mode === 'offline' ? (
          <div className="field">
            <label htmlFor="nick">Игровой ник</label>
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
            <div className="field">
              <label htmlFor="ely-user">Ely.by логин / email</label>
              <input id="ely-user" value={username} onChange={(e) => setUsername(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="ely-pass">Пароль</label>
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
          <button className="ghost-btn" onClick={onClose} disabled={busy}>
            Отмена
          </button>
          <button className="play-btn" style={{ width: 'auto', padding: '12px 18px' }} disabled={busy} onClick={() => void submit()}>
            <div className="play-copy">
              <strong style={{ fontSize: 14, letterSpacing: '0.04em' }}>{busy ? '…' : 'Сохранить'}</strong>
            </div>
          </button>
        </div>
      </div>
    </div>
  )
}
