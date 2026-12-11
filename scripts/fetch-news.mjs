#!/usr/bin/env node
/**
 * Aggregates public Telegram channel preview + Discord announcements into news.json.
 *
 * Env:
 *   TELEGRAM_CHANNEL   — public @username without @ (optional)
 *   DISCORD_BOT_TOKEN  — read-only bot token (GitHub Secret)
 *   DISCORD_CHANNEL_ID — announcements channel snowflake
 *   OUT                — output path (default public/news.json)
 */
import { writeFileSync, mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

const OUT = resolve(process.env.OUT || 'public/news.json')
const TELEGRAM_CHANNEL = process.env.TELEGRAM_CHANNEL || ''
const DISCORD_BOT_TOKEN = process.env.DISCORD_BOT_TOKEN || ''
const DISCORD_CHANNEL_ID = process.env.DISCORD_CHANNEL_ID || ''

function normalizeTitle(title) {
  return title.trim().toLowerCase().replace(/\s+/g, ' ')
}

function parseTelegram(html, channel) {
  const items = []
  const blocks = html.split('tgme_widget_message_wrap')
  for (let i = 1; i < blocks.length; i++) {
    const block = blocks[i]
    const dateMatch = block.match(/datetime="([^"]+)"/)
    const textMatch = block.match(/tgme_widget_message_text[^>]*>([\s\S]*?)<\/div>/)
    const linkMatch = block.match(/href="(https:\/\/t\.me\/[^"]+)"/)
    const imgMatch = block.match(/background-image:url\('([^']+)'\)/)
    if (!dateMatch || !textMatch) continue
    const text = textMatch[1]
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .trim()
    if (!text) continue
    const title = text.split('\n').find((l) => l.trim())?.trim().slice(0, 120) || 'Новость'
    items.push({
      id: `tg-${dateMatch[1]}-${title.slice(0, 24)}`,
      title,
      summary: text.replace(/\s+/g, ' ').slice(0, 220),
      body: text,
      url: linkMatch?.[1] || `https://t.me/s/${channel}`,
      image: imgMatch?.[1],
      source: 'telegram',
      badge: 'TELEGRAM',
      publishedAt: new Date(dateMatch[1]).toISOString(),
      readingMinutes: Math.max(1, Math.round(text.split(/\s+/).length / 180)),
    })
  }
  return items
}

async function fetchTelegram(channel) {
  if (!channel) return []
  const res = await fetch(`https://t.me/s/${channel}`, {
    headers: { 'User-Agent': 'IkariaLauncherNewsBot/0.1' },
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
      summary: (embed?.description || m.content || '').replace(/\s+/g, ' ').slice(0, 220),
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
    const key = normalizeTitle(item.title)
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

const items = dedupe([...tg, ...dc]).sort(
  (a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt),
)

const feed = {
  updatedAt: new Date().toISOString(),
  items,
}

mkdirSync(dirname(OUT), { recursive: true })
writeFileSync(OUT, JSON.stringify(feed, null, 2) + '\n', 'utf8')
console.log(`Wrote ${items.length} items → ${OUT}`)
