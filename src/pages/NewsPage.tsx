import type { NewsFeed } from '@shared/types'

export function NewsPage({ news }: { news: NewsFeed }) {
  return (
    <section className="panel">
      <h2>Новости</h2>
      <p className="lead">Анонсы с Telegram и Discord, без VPN — из статического news.json.</p>
      {news.items.length === 0 ? (
        <div className="news-item">
          <h3>Лента пуста</h3>
          <p>Когда workflow `fetch-news` опубликует новости, они появятся здесь.</p>
        </div>
      ) : (
        <div className="news-list">
          {news.items.map((item) => (
            <article key={item.id} className="news-item">
              <div className="sync-meta" style={{ marginBottom: 6 }}>
                {item.badge ?? item.source.toUpperCase()} ·{' '}
                {new Date(item.publishedAt).toLocaleString('ru-RU')}
              </div>
              <h3>{item.title}</h3>
              <p>{item.summary}</p>
              {item.url && (
                <p style={{ marginTop: 10 }}>
                  <button className="ghost-btn" onClick={() => void window.ikaria.openExternal(item.url!)}>
                    Открыть оригинал
                  </button>
                </p>
              )}
            </article>
          ))}
        </div>
      )}
    </section>
  )
}
