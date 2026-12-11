import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  decodeHtmlEntities,
  dedupeNews,
  htmlToPlainText,
  parseDiscordMessages,
  parseNewsFeed,
  parseTelegramPreviewHtml,
  splitTitleAndSummary,
  truncateSummary,
} from '../shared/news'
import {
  loadNewsFeed,
  readNewsCache,
  writeNewsCache,
} from '../electron/services/news-feed'

describe('news parser', () => {
  it('parses news.json and sorts by date', () => {
    const feed = parseNewsFeed({
      updatedAt: '2026-12-11T00:00:00.000Z',
      items: [
        {
          id: '1',
          title: 'Old',
          summary: 'a',
          source: 'manual',
          publishedAt: '2026-01-01T00:00:00.000Z',
        },
        {
          id: '2',
          title: 'New',
          summary: 'b',
          source: 'telegram',
          publishedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
    })
    expect(feed.items[0].title).toBe('New')
  })

  it('dedupes by id / normalized title', () => {
    const items = dedupeNews([
      {
        id: 'tg-10',
        title: 'Зима на Икарии',
        summary: '',
        source: 'telegram',
        publishedAt: '2026-12-01T00:00:00.000Z',
      },
      {
        id: 'tg-10',
        title: 'Зима на Икарии (dup)',
        summary: '',
        source: 'telegram',
        publishedAt: '2026-12-02T00:00:00.000Z',
      },
    ])
    expect(items).toHaveLength(1)
  })

  it('decodes HTML entities and converts <br> to newlines', () => {
    expect(decodeHtmlEntities('Сервер&#33; &amp; острова')).toBe('Сервер! & острова')
    expect(htmlToPlainText('Строка&nbsp;1<br/>Строка 2')).toBe('Строка 1\nСтрока 2')
  })

  it('splits title / summary from plain text', () => {
    const { title, summary } = splitTitleAndSummary(
      'Заголовок поста\nКороткое описание обновления сборки на островах Икарии.',
    )
    expect(title).toBe('Заголовок поста')
    expect(summary).toContain('Короткое описание')
    expect(truncateSummary('a'.repeat(200), 50).endsWith('…')).toBe(true)
  })

  it('parses telegram preview html with Cyrillic, entities, dates, and skips empty', () => {
    const html = `
      <div class="tgme_widget_message_wrap js-widget_message_wrap">
        <div class="tgme_widget_message" data-post="aeronautics_ikaria/42">
          <a class="tgme_widget_message_date" href="https://t.me/aeronautics_ikaria/42">
            <time datetime="2026-12-11T10:00:00+00:00"></time>
          </a>
          <div class="tgme_widget_message_text js-message_text">
            <b>Релиз 0.6.3</b><br/>Сервер&#33; Новые острова и баланс Create Aeronautics.
          </div>
        </div>
      </div>
      <div class="tgme_widget_message_wrap js-widget_message_wrap">
        <div class="tgme_widget_message" data-post="aeronautics_ikaria/41">
          <a href="https://t.me/aeronautics_ikaria/41"><time datetime="2026-12-10T09:00:00+00:00"></time></a>
          <div class="tgme_widget_message_photo"></div>
        </div>
      </div>
      <div class="tgme_widget_message_wrap js-widget_message_wrap">
        <div class="tgme_widget_message" data-post="aeronautics_ikaria/40">
          <a href="https://t.me/aeronautics_ikaria/40"><time datetime="2026-12-09T08:00:00+00:00"></time></a>
          <div class="tgme_widget_message_text js-message_text">Первая строка<br/><br/>Вторая строка про вайп.</div>
        </div>
      </div>
    `
    const items = parseTelegramPreviewHtml(html, 'aeronautics_ikaria')
    expect(items).toHaveLength(2)
    expect(items[0].id).toBe('tg-42')
    expect(items[0].url).toBe('https://t.me/aeronautics_ikaria/42')
    expect(items[0].title).toContain('Релиз 0.6.3')
    expect(items[0].summary).toMatch(/Сервер!/)
    expect(items[0].publishedAt).toBe('2026-12-11T10:00:00.000Z')
    expect(items[0].source).toBe('telegram')
    expect(items[1].title).toBe('Первая строка')
    expect(items[1].summary).toContain('Вторая строка')
  })

  it('parses discord messages', () => {
    const items = parseDiscordMessages([
      {
        id: '99',
        content: 'Релиз v0.6.3\nПодробности внутри',
        timestamp: '2026-12-11T12:00:00.000Z',
        embeds: [{ title: 'Релиз v0.6.3', description: 'Готово' }],
      },
    ])
    expect(items[0].id).toBe('dc-99')
    expect(items[0].badge).toBe('DISCORD')
  })
})

describe('news disk cache fallback', () => {
  it('falls back to news-cache.json when live Telegram and static feed fail', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ikaria-news-'))
    const cachePath = join(dir, 'news-cache.json')
    writeNewsCache(cachePath, {
      updatedAt: '2026-12-01T00:00:00.000Z',
      items: [
        {
          id: 'tg-1',
          title: 'Кэш новость',
          summary: 'Из диска',
          source: 'telegram',
          publishedAt: '2026-12-01T00:00:00.000Z',
        },
      ],
    })

    const fetchImpl = vi.fn(async () => {
      throw new Error('network down')
    })

    const feed = await loadNewsFeed({
      cachePath,
      newsUrl: '',
      bundledPaths: [],
      fetchImpl: fetchImpl as unknown as typeof fetch,
      skipCacheWrite: true,
    })

    expect(feed.items).toHaveLength(1)
    expect(feed.items[0].title).toBe('Кэш новость')
    expect(readNewsCache(cachePath)?.items[0].id).toBe('tg-1')
  })

  it('writes cache after a successful live Telegram fetch', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'ikaria-news-'))
    const cachePath = join(dir, 'news-cache.json')
    const html = `
      <div class="tgme_widget_message_wrap">
        <div data-post="aeronautics_ikaria/7">
          <a href="https://t.me/aeronautics_ikaria/7"><time datetime="2026-12-11T12:00:00+00:00"></time></a>
          <div class="tgme_widget_message_text js-message_text">Живой пост<br/>Текст</div>
        </div>
      </div>
    `
    const fetchImpl = vi.fn(async (url: string | URL | Request) => {
      expect(String(url)).toContain('t.me/s/aeronautics_ikaria')
      return {
        ok: true,
        async text() {
          return html
        },
      } as Response
    })

    const feed = await loadNewsFeed({
      cachePath,
      newsUrl: '',
      bundledPaths: [],
      fetchImpl: fetchImpl as unknown as typeof fetch,
    })

    expect(feed.items[0].title).toBe('Живой пост')
    const cached = JSON.parse(readFileSync(cachePath, 'utf8'))
    expect(cached.items[0].id).toBe('tg-7')
  })
})

describe('news refresh interval', () => {
  it('polls at most once per minute-ish (was 15 min)', async () => {
    const { NEWS_REFRESH_INTERVAL_MS } = await import('../shared/news')
    expect(NEWS_REFRESH_INTERVAL_MS).toBeLessThanOrEqual(60_000)
    expect(NEWS_REFRESH_INTERVAL_MS).toBeGreaterThanOrEqual(30_000)
  })
})
