import type { NewsItem, SyncProgress } from '@shared/types'
import { PlayIcon } from '../icons'

interface Props {
  progress: SyncProgress
  playLabel: { title: string; sub: string }
  busy: boolean
  installed: { packVersion?: string; minecraft?: string; neoforge?: string; files?: number } | null
  latestNews?: NewsItem
  error: string | null
  onPlay: () => void
  onOpenNews: () => void
}

export function PlayPage({
  progress,
  playLabel,
  busy,
  installed,
  latestNews,
  error,
  onPlay,
  onOpenNews,
}: Props) {
  const total = Math.max(progress.total, 1)
  const pct =
    progress.phase === 'idle' || progress.phase === 'running'
      ? 100
      : Math.min(100, Math.round((progress.current / total) * 100))

  const dateLabel = latestNews
    ? new Date(latestNews.publishedAt).toLocaleDateString('ru-RU', {
        day: 'numeric',
        month: 'long',
      })
    : ''

  return (
    <>
      <section className="content">
        <div>
          <p className="eyebrow">Добро пожаловать на борт</p>
          <h2 className="hero-title">Небесные острова, воздушные корабли</h2>
          <p className="hero-sub">
            Русскоязычный сервер Create & Aeronautics. Борьба техники с природой.
          </p>
        </div>

        <div className="sync-card">
          <div className="sync-head">
            <div className="ok">✓</div>
            <div>
              <div className="sync-title">{progress.error ? 'Нужно внимание' : progress.label}</div>
              <div className="sync-meta">
                v{installed?.packVersion ?? '—'} · NeoForge {installed?.minecraft ?? '1.21.1'} · Java 21
              </div>
            </div>
          </div>
          <div className="sync-files">
            {progress.detail ?? (installed?.files ? `${installed.files} / ${installed.files} файлов` : 'Ожидание проверки')}
          </div>
          <div className="progress" aria-hidden>
            <span style={{ width: `${pct}%` }} />
          </div>
        </div>

        <button className="play-btn" disabled={busy && progress.phase !== 'error'} onClick={onPlay}>
          <div className="play-icon">
            <PlayIcon />
          </div>
          <div className="play-copy">
            <strong>{playLabel.title}</strong>
            <span>{playLabel.sub}</span>
          </div>
          <div className="play-arrow">→</div>
        </button>

        {error && <div className="error-box">{error}</div>}
        {progress.error && <div className="error-box">{progress.error}</div>}
      </section>

      <div className="bottom-row">
        <article className="news-card">
          <header>
            <span>Новости</span>
            <button className="ghost-btn" onClick={onOpenNews}>
              Все новости
            </button>
          </header>
          <div className="news-thumb">
            <span className="tag">{latestNews?.badge ?? 'СОБЫТИЕ'}</span>
          </div>
          <div className="news-body">
            <h3>{latestNews?.title ?? 'Пока тихо на островах'}</h3>
            <p>{latestNews?.summary ?? 'Лента новостей появится после первого обновления news.json.'}</p>
            <small>
              {dateLabel}
              {latestNews?.readingMinutes ? ` · ${latestNews.readingMinutes} мин чтения` : ''}
            </small>
          </div>
        </article>
      </div>
    </>
  )
}
