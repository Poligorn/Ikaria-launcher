import { describe, expect, it } from 'vitest'
import {
  dedupeNews,
  parseDiscordMessages,
  parseNewsFeed,
  parseTelegramPreviewHtml,
} from '../shared/news'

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

  it('dedupes by normalized title', () => {
    const items = dedupeNews([
      {
        id: '1',
        title: 'Зима на Икарии',
        summary: '',
        source: 'telegram',
        publishedAt: '2026-12-01T00:00:00.000Z',
      },
      {
        id: '2',
        title: '  зима на икарии ',
        summary: '',
        source: 'discord',
        publishedAt: '2026-12-02T00:00:00.000Z',
      },
    ])
    expect(items).toHaveLength(1)
  })

  it('parses telegram preview html', () => {
    const html = `
      <div class="tgme_widget_message_wrap">
        <a href="https://t.me/ikaria_online/10"></a>
        <time datetime="2026-12-11T10:00:00+00:00"></time>
        <div class="tgme_widget_message_text">Заголовок<br/>Текст новости про острова</div>
      </div>
    `
    const items = parseTelegramPreviewHtml(html, 'ikaria_online')
    expect(items).toHaveLength(1)
    expect(items[0].title).toContain('Заголовок')
    expect(items[0].source).toBe('telegram')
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
