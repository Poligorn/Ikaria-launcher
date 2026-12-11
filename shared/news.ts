import type { NewsFeed, NewsItem } from './types'

/** Public Telegram channel used for live Home news (no bot token). */
export const TELEGRAM_NEWS_CHANNEL = 'aeronautics_ikaria'
export const TELEGRAM_PREVIEW_URL = `https://t.me/s/${TELEGRAM_NEWS_CHANNEL}`

/** How many posts to keep from t.me/s preview (newest first). */
export const TELEGRAM_NEWS_LIMIT = 10

/**
 * Limitations (public preview only):
 * - Depends on Telegram’s `t.me/s/<channel>` HTML (`tgme_widget_message_*`).
 * - No bot token; private channels are unsupported.
 * - ISP blocks of t.me are mitigated by static `news.json` + disk `news-cache.json`.
 */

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
    const key = item.id.startsWith('tg-') ? item.id : normalizeTitle(item.title)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(item)
  }
  return out
}

function normalizeTitle(title: string): string {
  return title.trim().toLowerCase().replace(/\s+/g, ' ')
}

/** Decode named + numeric HTML entities (incl. Cyrillic / &#33;). */
export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      try {
        return String.fromCodePoint(parseInt(hex, 16))
      } catch {
        return ''
      }
    })
    .replace(/&#(\d+);/g, (_, num: string) => {
      try {
        return String.fromCodePoint(Number(num))
      } catch {
        return ''
      }
    })
    .replace(/&nbsp;/gi, ' ')
    .replace(/&quot;/gi, '"')
    .replace(/&apos;/gi, "'")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
}

/** Strip Telegram preview HTML → plain text (keeps newlines from <br>). */
export function htmlToPlainText(html: string): string {
  const withBreaks = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<\/div>/gi, '\n')
    // Prefer emoji fallback text inside <b>…</b> of tg-emoji widgets
    .replace(/<tg-emoji[\s\S]*?<b>([\s\S]*?)<\/b>[\s\S]*?<\/tg-emoji>/gi, '$1')
  const stripped = withBreaks.replace(/<[^>]+>/g, '')
  return decodeHtmlEntities(stripped)
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

export function truncateSummary(text: string, max = 160): string {
  const compact = text.replace(/\s+/g, ' ').trim()
  if (compact.length <= max) return compact
  const slice = compact.slice(0, max - 1)
  const cut = slice.lastIndexOf(' ')
  const base = cut > 40 ? slice.slice(0, cut) : slice
  return `${base.trimEnd()}…`
}

/**
 * Title = first bold line if present, else first non-empty line.
 * Summary = remaining body (or rest of first line), ~140–180 chars.
 */
const EMOJI_ONLY =
  /^(?:[\p{Extended_Pictographic}\uFE0F\u200D\s]|❗️|‼️|✨|❤️|🔥|🎄|🟥)+$/u

export function splitTitleAndSummary(plain: string): { title: string; summary: string } {
  const lines = plain
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  if (!lines.length) return { title: '', summary: '' }

  const titleIdx = Math.max(
    0,
    lines.findIndex((l) => !EMOJI_ONLY.test(l) && l.replace(EMOJI_ONLY, '').trim().length >= 3),
  )
  const title = lines[titleIdx >= 0 ? titleIdx : 0].slice(0, 120).trim()
  const rest = lines.filter((_, i) => i !== (titleIdx >= 0 ? titleIdx : 0)).join(' ').trim()
  const summarySource = rest || plain.slice(title.length).trim() || plain
  return {
    title,
    summary: truncateSummary(summarySource || title, 160),
  }
}

/** Prefer bold first segment from raw HTML when present (ignore emoji widgets). */
export function extractPreferredTitle(html: string, plainFallback: string): string {
  const withoutEmoji = html.replace(/<tg-emoji[\s\S]*?<\/tg-emoji>/gi, '')
  const bold = withoutEmoji.match(/<(?:b|strong)[^>]*>([\s\S]*?)<\/(?:b|strong)>/i)
  if (bold) {
    const t = htmlToPlainText(bold[1]).split('\n').find((l) => l.trim())?.trim()
    if (t && t.length >= 3) return t.slice(0, 120)
  }
  return plainFallback.split('\n').find((l) => l.trim())?.trim().slice(0, 120) ?? ''
}

function extractPostUrl(block: string, channel: string): string | undefined {
  const dataPost = block.match(/data-post="([^"]+)"/)
  if (dataPost?.[1] && /^\w+\/\d+$/.test(dataPost[1])) {
    return `https://t.me/${dataPost[1]}`
  }
  const escaped = channel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const direct = block.match(new RegExp(`href="(https://t\\.me/${escaped}/\\d+)"`))
  if (direct) return direct[1]
  const any = block.match(/href="(https:\/\/t\.me\/[^"?#]+\/\d+)"/)
  return any?.[1]
}

function postIdFromUrl(url: string | undefined, channel: string, fallback: string): string {
  const m = url?.match(/\/(\d+)(?:\?|$)/)
  if (m) return `tg-${m[1]}`
  return `tg-${channel}-${fallback}`
}

/**
 * Parse public Telegram channel preview HTML (`https://t.me/s/<channel>`).
 * Newest posts first; skips empty / media-only messages without text.
 */
export function parseTelegramPreviewHtml(
  html: string,
  channel: string = TELEGRAM_NEWS_CHANNEL,
  limit: number = TELEGRAM_NEWS_LIMIT,
): NewsItem[] {
  const items: NewsItem[] = []
  const blocks = html.split(/tgme_widget_message_wrap\b/)
  for (let i = 1; i < blocks.length; i++) {
    const block = blocks[i]
    // Skip "load more" / service wrappers without a real bubble text
    if (!/tgme_widget_message_text/.test(block)) continue

    const dateMatch = block.match(/datetime="([^"]+)"/)
    const textMatch = block.match(/class="[^"]*tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/)
    if (!dateMatch || !textMatch) continue

    const textHtml = textMatch[1]
    const plain = htmlToPlainText(textHtml)
    if (!plain) continue

    const preferredTitle = extractPreferredTitle(textHtml, plain)
    const { title: splitTitle, summary } = splitTitleAndSummary(plain)
    const title = (preferredTitle || splitTitle).trim()
    if (!title) continue
    const summaryText =
      preferredTitle && plain.startsWith(preferredTitle)
        ? truncateSummary(plain.slice(preferredTitle.length).trim() || plain, 160)
        : summary

    const url = extractPostUrl(block, channel)
    const imgMatch = block.match(/background-image:url\('([^']+)'\)/)
    const publishedAt = new Date(dateMatch[1])
    if (Number.isNaN(publishedAt.getTime())) continue

    items.push({
      id: postIdFromUrl(url, channel, dateMatch[1]),
      title,
      summary: truncateSummary(summaryText || plain, 160),
      body: plain,
      url: url ?? `https://t.me/${channel}`,
      image: imgMatch?.[1]?.startsWith('//') ? `https:${imgMatch[1]}` : imgMatch?.[1],
      source: 'telegram',
      badge: 'TELEGRAM',
      publishedAt: publishedAt.toISOString(),
      readingMinutes: Math.max(1, Math.round(plain.split(/\s+/).length / 180)),
    })
  }

  items.sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
  return dedupeNews(items).slice(0, limit)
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
      const summary = truncateSummary(embed?.description || m.content || '', 160)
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

export function feedFromTelegramItems(items: NewsItem[]): NewsFeed {
  return {
    updatedAt: new Date().toISOString(),
    items: dedupeNews(items).sort(
      (a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt),
    ),
  }
}

/** How often the Home page re-fetches news (ms). The main process has no in-memory cache, so every poll is live. */
export const NEWS_REFRESH_INTERVAL_MS = 60_000
