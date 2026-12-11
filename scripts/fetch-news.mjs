#!/usr/bin/env node
/**
 * Aggregates public Telegram channel preview (+ optional Discord) into news.json.
 *
 * Default Telegram channel: aeronautics_ikaria (https://t.me/s/aeronautics_ikaria).
 * Same HTML shape as the in-app parser (shared/news.ts). Limitations: public
 * channels only; depends on t.me/s/ markup; ISP blocks need the committed news.json.
 *
 * Env:
 *   TELEGRAM_CHANNEL   — public @username without @ (default: aeronautics_ikaria)
 *   DISCORD_BOT_TOKEN  — read-only bot token (GitHub Secret)
 *   DISCORD_CHANNEL_ID — announcements channel snowflake
 *   OUT                — output path (default public/news.json)
 */
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

const OUT = resolve(process.env.OUT || 'public/news.json')
const TELEGRAM_CHANNEL = process.env.TELEGRAM_CHANNEL || 'aeronautics_ikaria'
const DISCORD_BOT_TOKEN = process.env.DISCORD_BOT_TOKEN || ''
const DISCORD_CHANNEL_ID = process.env.DISCORD_CHANNEL_ID || ''
const LIMIT = 10

function normalizeTitle(title) {
  return title.trim().toLowerCase().replace(/\s+/g, ' ')
}

function decodeHtmlEntities(input) {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => {
      try {
        return String.fromCodePoint(parseInt(hex, 16))
      } catch {
        return ''
      }
    })
    .replace(/&#(\d+);/g, (_, num) => {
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

function htmlToPlainText(html) {
  const withBreaks = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<\/div>/gi, '\n')
    .replace(/<tg-emoji[\s\S]*?<b>([\s\S]*?)<\/b>[\s\S]*?<\/tg-emoji>/gi, '$1')
  return decodeHtmlEntities(withBreaks.replace(/<[^>]+>/g, ''))
    .replace(/\r/g, '')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function truncateSummary(text, max = 160) {
  const compact = text.replace(/\s+/g, ' ').trim()
  if (compact.length <= max) return compact
  const slice = compact.slice(0, max - 1)
  const cut = slice.lastIndexOf(' ')
  const base = cut > 40 ? slice.slice(0, cut) : slice
  return `${base.trimEnd()}…`
}

function parseTelegram(html, channel) {
  const items = []
  const blocks = html.split(/tgme_widget_message_wrap\b/)
  for (let i = 1; i < blocks.length; i++) {
    const block = blocks[i]
    if (!/tgme_widget_message_text/.test(block)) continue
    const dateMatch = block.match(/datetime="([^"]+)"/)
    const textMatch = block.match(
      /class="[^"]*tgme_widget_message_text[^"]*"[^>]*>([\s\S]*?)<\/div>/,
    )
    if (!dateMatch || !textMatch) continue
    const plain = htmlToPlainText(textMatch[1])
    if (!plain) continue

    const withoutEmoji = textMatch[1].replace(/<tg-emoji[\s\S]*?<\/tg-emoji>/gi, '')
    const bold = withoutEmoji.match(/<(?:b|strong)[^>]*>([\s\S]*?)<\/(?:b|strong)>/i)
    const boldTitle = bold
      ? htmlToPlainText(bold[1]).split('\n').find((l) => l.trim())?.trim()
      : ''
    const emojiOnly =
      /^(?:[\p{Extended_Pictographic}\uFE0F\u200D\s]|❗️|‼️|✨|❤️|🔥|🎄|🟥)+$/u
    const lines = plain
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
    const titleIdx = Math.max(
      0,
      lines.findIndex((l) => !emojiOnly.test(l) && l.length >= 3),
    )
    const title = (
      boldTitle && boldTitle.length >= 3 ? boldTitle : lines[titleIdx] || lines[0] || 'Новость'
    ).slice(0, 120)
    const rest =
      lines.filter((_, i) => i !== titleIdx).join(' ').trim() ||
      plain.slice(title.length).trim() ||
      plain

    const dataPost = block.match(/data-post="([^"]+)"/)
    let url =
      dataPost?.[1] && /^\w+\/\d+$/.test(dataPost[1])
        ? `https://t.me/${dataPost[1]}`
        : undefined
    if (!url) {
      const link = block.match(/href="(https:\/\/t\.me\/[^"?#]+\/\d+)"/)
      url = link?.[1]
    }
    if (!url) {
      const any = block.match(/href="(https:\/\/t\.me\/[^"?#]+\/\d+)"/)
      url = any?.[1]
    }
    const postId = url?.match(/\/(\d+)(?:\?|$)/)?.[1]
    const imgMatch = block.match(/background-image:url\('([^']+)'\)/)
    const publishedAt = new Date(dateMatch[1])
    if (Number.isNaN(publishedAt.getTime())) continue

    items.push({
      id: postId ? `tg-${postId}` : `tg-${channel}-${dateMatch[1]}`,
      title,
      summary: truncateSummary(rest || plain),
      body: plain,
      url: url || `https://t.me/${channel}`,
      image: imgMatch?.[1]?.startsWith('//') ? `https:${imgMatch[1]}` : imgMatch?.[1],
      source: 'telegram',
      badge: 'TELEGRAM',
      publishedAt: publishedAt.toISOString(),
      readingMinutes: Math.max(1, Math.round(plain.split(/\s+/).length / 180)),
    })
  }
  return items
}

async function fetchTelegram(channel) {
  if (!channel) return []
  const res = await fetch(`https://t.me/s/${channel}`, {
    headers: { 'User-Agent': 'IkariaLauncherNewsBot/0.1 (+https://mc-asi.online)' },
  })
  if (!res.ok) {
    console.warn(`Telegram preview HTTP ${res.status}`)
    return []
  }
  return parseTelegram(await res.text(), channel)
}

async function fetchDiscord(token, channelId) {
  if (!token || !channelId) return []
  const res = await fetch(`https://discord.com/api/v10/channels/${channelId}/messages?limit=20`, {
    headers: { Authorization: `Bot ${token}` },
  })
  if (!res.ok) {
    console.warn(`Discord API HTTP ${res.status}`)
    return []
  }
  const messages = await res.json()
  return messages.map((m) => {
    const embed = m.embeds?.[0]
    const title =
      embed?.title?.trim() ||
      m.content.split('\n').find((l) => l.trim())?.trim().slice(0, 120) ||
      'Анонс'
    return {
      id: `dc-${m.id}`,
      title,
      summary: truncateSummary(embed?.description || m.content || ''),
      body: m.content || embed?.description,
      url: embed?.url,
      image: embed?.image?.url,
      source: 'discord',
      badge: 'DISCORD',
      publishedAt: new Date(m.timestamp).toISOString(),
      readingMinutes: Math.max(1, Math.round((m.content || '').split(/\s+/).length / 180)),
    }
  })
}

function dedupe(items) {
  const seen = new Set()
  const out = []
  for (const item of items) {
    const key = item.id.startsWith('tg-') ? item.id : normalizeTitle(item.title)
    if (seen.has(key)) continue
    seen.add(key)
    out.push(item)
  }
  return out
}

const [tg, dc] = await Promise.all([
  fetchTelegram(TELEGRAM_CHANNEL),
  fetchDiscord(DISCORD_BOT_TOKEN, DISCORD_CHANNEL_ID),
])

const items = dedupe([...tg, ...dc])
  .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
  .slice(0, LIMIT)

const feed = {
  updatedAt: new Date().toISOString(),
  items,
}

mkdirSync(dirname(OUT), { recursive: true })
writeFileSync(OUT, JSON.stringify(feed, null, 2) + '\n', 'utf8')
console.log(`Wrote ${items.length} items from @${TELEGRAM_CHANNEL} → ${OUT}`)
