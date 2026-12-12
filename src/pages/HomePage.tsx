import type { NewsItem, ServerStatus } from '@shared/types'
import { MAINTENANCE_LABEL, signalBarsFromLatency } from '@shared/server-status'
import type { PackUpdateInfo } from '@shared/packwiz'
import { LauncherLogPanel } from '../components/LauncherLogPanel'
import { playButtonHelper, playButtonLabel, playButtonState } from '@shared/play-button'

interface Props {
  server: ServerStatus
  news: NewsItem[]
  packVersion?: string
  minecraft?: string
  neoforge?: string
  /** Remote pack version vs installed (null = unknown / offline). */
  packUpdate?: PackUpdateInfo | null
  error: string | null
  busy: boolean
  /** Game process is alive: the log panel shows the game's latest.log. */
  gameRunning?: boolean
  onPlay: () => void
  onOpenNews: (item: NewsItem) => void
}

function formatDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('ru-RU', {
      day: 'numeric',
      month: 'long',
      year: 'numeric',
    })
  } catch {
    return iso
  }
}

export function HomePage({
  server,
  news,
  packVersion,
  minecraft,
  neoforge,
  packUpdate,
  error,
  busy,
  gameRunning = false,
  onPlay,
  onOpenNews,
}: Props) {
  const online = server.online
  const players = server.players
  const items = news.slice(0, 3)
  const buttonState = playButtonState(packVersion, packUpdate)
  const hasPackUpdate = buttonState === 'update'
  const maintenance = server.maintenance === true
  const bars = signalBarsFromLatency(online && !maintenance, server.latencyMs)

  return (
    <div className="home-view">
      <header className="home-header">
        <p className="server-kicker">Сервер Ikaria · mc-asi.online</p>
        <img
          className="logo-img pixel"
          src="./ui/logo-aeronautics-ikaria.png"
          alt="Aeronautics Ikaria"
        />
        <p className="tagline">Покорите небо и восстановите цивилизацию</p>
      </header>

      <div className="home-grid">
        <section className="news-column">
          <h2 className="section-label">Новости</h2>
          <div className="news-stack">
            {items.length === 0 ? (
              <div className="news-card">
                <div className="news-date">—</div>
                <h3>Новостей пока нет</h3>
                <p>Не удалось загрузить ленту Telegram. Проверьте сеть или откройте t.me/aeronautics_ikaria.</p>
              </div>
            ) : (
              items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="news-card"
                  onClick={() => onOpenNews(item)}
                >
                  <div className="news-date">{formatDate(item.publishedAt)}</div>
                  <h3>{item.title}</h3>
                  <p>{item.summary}</p>
                </button>
              ))
            )}
          </div>
        </section>

        <div className="play-stack">
          <LauncherLogPanel followSession={busy} gameRunning={gameRunning} />

          <aside className="play-card">
            <div className="status-row">
              <div
                className={`status-left ${maintenance ? 'maintenance' : online ? '' : 'offline'}`}
                title={maintenance ? MAINTENANCE_LABEL : undefined}
              >
                <span className={`status-sq ${maintenance ? 'warn' : online ? '' : 'off'}`} />
                {maintenance
                  ? MAINTENANCE_LABEL
                  : online
                    ? 'Сервер работает'
                    : 'Сервер недоступен'}
              </div>
              <div
                className="ping"
                style={{ color: online && !maintenance ? undefined : 'var(--text-muted)' }}
              >
                <span className="ping-bars" aria-hidden>
                  {[0, 1, 2, 3].map((i) => (
                    <i
                      key={i}
                      className={i < bars.active ? `on tone-${bars.tone}` : undefined}
                    />
                  ))}
                </span>
                {online && !maintenance && server.latencyMs != null ? `${server.latencyMs} мс` : '—'}
              </div>
            </div>

            <div className="players">
              <strong>{online && !maintenance && players ? players.online : '—'}</strong>
              <span>из {online && !maintenance && players ? players.max : '—'} игроков</span>
            </div>

            <div className="version-lines">
              Сборка {packVersion ?? '—'} · Minecraft {minecraft ?? '1.21.1'}
              <br />
              NeoForge {neoforge ?? '21.1.250'}
            </div>

            <button
              type="button"
              className="bevel-btn"
              data-state={buttonState}
              disabled={busy}
              onClick={onPlay}
            >
              {playButtonLabel(buttonState, busy)}
            </button>
            <p className={`helper ${hasPackUpdate ? 'helper-update' : ''}`}>
              {playButtonHelper(buttonState, packUpdate)}
            </p>
            {error && <div className="error-box">{error}</div>}
          </aside>
        </div>
      </div>
    </div>
  )
}
