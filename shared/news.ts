import type { NewsFeed, NewsItem } from './types'

export function emptyNewsFeed(): NewsFeed {
  return { updatedAt: new Date(0).toISOString(), items: [] }
}

export function parseNewsFeed(raw: unknown): NewsFeed {
  if (!raw || typeof raw !== 'object') return emptyNewsFeed()
  const data = raw as Record<string, unknown>
  const itemsRaw = Array.isArray(data.items) ? data.items : []
  const items: NewsItem[] = []
  for (const item of itemsRaw) {
    if (!item || typeof item !== 'object') continue
    const row = item as Record<string, unknown>
    if (!row.id || !row.title || !row.publishedAt) continue
    items.push({
      id: String(row.id),
      title: String(row.title),
      summary: String(row.summary ?? ''),
      body: row.body ? String(row.body) : undefined,
      url: row.url ? String(row.url) : undefined,
      image: row.image ? String(row.image) : undefined,
      source: (row.source as NewsItem['source']) ?? 'manual',
      badge: row.badge ? String(row.badge) : undefined,
      publishedAt: String(row.publishedAt),
      readingMinutes: typeof row.readingMinutes === 'number' ? row.readingMinutes : undefined,
    })
  }
  items.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
  return {
    updatedAt: String(data.updatedAt ?? new Date().toISOString()),
    items: dedupeNews(items),
  }
}

export function dedupeNews(items: NewsItem[]): NewsItem[] {
  const seen = new Set<string>()
  const out: NewsItem[] = []
  for (const item of items) {
    const key = normalizeTitle(item.title)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(item)
  }
  return out
}

function normalizeTitle(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, ' ')
}

/** Minimal Telegram public preview HTML parser (t.me/s/<channel>). */
export function parseTelegramPreviewHtml(html: string, channel: string): NewsItem[] {
  const items: NewsItem[] = []
  const blocks = html.split('tgme_widget_message_wrap')
  for (let i = 1; i < blocks.length; i++) {
    const block = blocks[i]
    const dateMatch = block.match(/datetime="([^"]+)"/)
    const textMatch = block.match(/tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/)
    const linkMatch = block.match(/href="(https:\/\/t\.me\/[^"]+)"/)
    const imgMatch = block.match(/background-image:url\('([^']+)'\)/)
    if (!dateMatch || !textMatch) continue
    const textHtml = textMatch[1]
    const text = textHtml
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .trim()
    if (!text) continue
    const title = text.split('\n').find((l) => l.trim())?.trim().slice(0, 120) ?? 'Новость'
    const summary = text.replace(/\s+/g, ' ').slice(0, 220)
    const url = linkMatch?.[1] ?? `https://t.me/s/${channel}`
    items.push({
      id: `tg-${dateMatch[1]}-${title.slice(0, 24)}`,
      title,
      summary,
      body: text,
      url,
      image: imgMatch?.[1],
      source: 'telegram',
      badge: 'TELEGRAM',
      publishedAt: new Date(dateMatch[1]).toISOString(),
      readingMinutes: Math.max(1, Math.round(text.split(/\s+/).length / 180)),
    })
  }
  return items
}

export interface DiscordMessageLike {
  id: string
  content: string
  timestamp: string
  embeds?: Array<{ title?: string; description?: string; url?: string; image?: { url?: string } }>
}

export function parseDiscordMessages(
  messages: DiscordMessageLike[],
  channelUrl?: string,
): NewsItem[] {
  return messages
    .map((m) => {
      const embed = m.embeds?.[0]
      const title =
        embed?.title?.trim() ||
        m.content.split('\n').find((l) => l.trim())?.trim().slice(0, 120) ||
        'Анонс'
      const summary = (embed?.description || m.content).replace(/\s+/g, ' ').slice(0, 220)
      return {
        id: `dc-${m.id}`,
        title,
        summary,
        body: m.content || embed?.description,
        url: embed?.url || (channelUrl ? `${channelUrl}/${m.id}` : undefined),
        image: embed?.image?.url,
        source: 'discord' as const,
        badge: 'DISCORD',
        publishedAt: new Date(m.timestamp).toISOString(),
        readingMinutes: Math.max(1, Math.round((m.content || '').split(/\s+/).length / 180)),
      }
    })
    .filter((i) => i.title)
}
