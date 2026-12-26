/**
 * Live Home news: Telegram public preview → static news.json → disk cache.
 *
 * Limitations: public channels only; depends on `t.me/s/` HTML; ISP blocks of
 * t.me are mitigated by `news.json` and `userData/news-cache.json`.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { app } from 'electron'
import {
  TELEGRAM_NEWS_CHANNEL,
  TELEGRAM_PREVIEW_URL,
  emptyNewsFeed,
  feedFromTelegramItems,
  parseNewsFeed,
  parseTelegramPreviewHtml,
} from '../../shared/news'
import type { NewsFeed } from '../../shared/types'
import { mirrorUrlForNews } from '../../shared/download-mirror'

export const NEWS_FETCH_TIMEOUT_MS = 10_000
export type FetchFn = typeof fetch

export function getNewsCachePath(userDataRoot?: string): string {
  if (userDataRoot) return join(userDataRoot, 'news-cache.json')
  try {
    return join(app.getPath('userData'), 'news-cache.json')
  } catch {
    return join(process.cwd(), 'news-cache.json')
  }
}

export function readNewsCache(cachePath: string): NewsFeed | null {
  try {
    if (!existsSync(cachePath)) return null
    const feed = parseNewsFeed(JSON.parse(readFileSync(cachePath, 'utf8')))
    return feed.items.length ? feed : null
  } catch {
    return null
  }
}

export function writeNewsCache(cachePath: string, feed: NewsFeed): void {
  mkdirSync(dirname(cachePath), { recursive: true })
  writeFileSync(cachePath, `${JSON.stringify(feed, null, 2)}\n`, 'utf8')
}

export async function fetchTelegramPreviewFeed(
  channel: string = TELEGRAM_NEWS_CHANNEL,
  fetchImpl: FetchFn = fetch,
  timeoutMs: number = NEWS_FETCH_TIMEOUT_MS,
): Promise<NewsFeed | null> {
  const url = `https://t.me/s/${channel}`
  const res = await fetchImpl(url, {
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      'User-Agent': 'IkariaLauncher/0.1 (+https://mc-asi.online; news)',
      Accept: 'text/html,application/xhtml+xml',
    },
  })
  if (!res.ok) return null
  const html = await res.text()
  const items = parseTelegramPreviewHtml(html, channel)
  if (!items.length) return null
  return feedFromTelegramItems(items)
}

function loadNewsJsonFiles(paths: string[]): NewsFeed | null {
  for (const path of paths) {
    if (!existsSync(path)) continue
    try {
      const feed = parseNewsFeed(JSON.parse(readFileSync(path, 'utf8')))
      if (feed.items.length) return feed
    } catch {
      /* try next */
    }
  }
  return null
}

function defaultBundledPaths(): string[] {
  const paths: string[] = []
  try {
    paths.push(join(process.resourcesPath, 'news.json'))
    paths.push(join(app.getAppPath(), 'public', 'news.json'))
    paths.push(join(app.getAppPath(), 'news.json'))
  } catch {
    /* non-electron test env */
  }
  return paths
}

async function resolveNewsUrl(explicit?: string): Promise<string> {
  if (explicit !== undefined) return explicit
  try {
    // Dynamic import keeps this module loadable in Vitest without Electron paths.
    const { getManifest } = await import('./manifest')
    return getManifest().newsUrl || ''
  } catch {
    return ''
  }
}

async function loadRemoteNewsJson(
  newsUrl: string,
  fetchImpl: FetchFn,
  timeoutMs: number,
): Promise<NewsFeed | null> {
  if (!newsUrl) return null
  try {
    const res = await fetchImpl(newsUrl, {
      signal: AbortSignal.timeout(timeoutMs),
      headers: { Accept: 'application/json' },
    })
    if (!res.ok) return null
    const feed = parseNewsFeed(await res.json())
    return feed.items.length ? feed : null
  } catch {
    return null
  }
}

export interface LoadNewsOptions {
  channel?: string
  newsUrl?: string
  cachePath?: string
  bundledPaths?: string[]
  fetchImpl?: FetchFn
  timeoutMs?: number
  skipCacheWrite?: boolean
}

/**
 * Fallback chain:
 * 1) Live `https://t.me/s/<channel>`
 * 2) Static `news.json` (remote URL then bundled files)
 * 3) Disk `news-cache.json`
 * 4) Empty feed (no placeholder posts)
 */
export async function loadNewsFeed(options: LoadNewsOptions = {}): Promise<NewsFeed> {
  const channel = options.channel ?? TELEGRAM_NEWS_CHANNEL
  const fetchImpl = options.fetchImpl ?? fetch
  const timeoutMs = options.timeoutMs ?? NEWS_FETCH_TIMEOUT_MS
  const cachePath = options.cachePath ?? getNewsCachePath()
  const newsUrl = await resolveNewsUrl(options.newsUrl)

  try {
    const live = await fetchTelegramPreviewFeed(channel, fetchImpl, timeoutMs)
    if (live?.items.length) {
      if (!options.skipCacheWrite) writeNewsCache(cachePath, live)
      return live
    }
  } catch {
    /* t.me blocked / timed out */
  }

  const remote = await loadRemoteNewsJson(newsUrl, fetchImpl, timeoutMs)
  if (remote?.items.length) {
    if (!options.skipCacheWrite) writeNewsCache(cachePath, remote)
    return remote
  }

  const newsMirror = mirrorUrlForNews(newsUrl)
  if (newsMirror) {
    const mirrored = await loadRemoteNewsJson(newsMirror, fetchImpl, timeoutMs)
    if (mirrored?.items.length) {
      if (!options.skipCacheWrite) writeNewsCache(cachePath, mirrored)
      return mirrored
    }
  }

  const bundled = loadNewsJsonFiles(options.bundledPaths ?? defaultBundledPaths())
  if (bundled?.items.length) {
    if (!options.skipCacheWrite) writeNewsCache(cachePath, bundled)
    return bundled
  }

  const cached = readNewsCache(cachePath)
  if (cached?.items.length) return cached

  return emptyNewsFeed()
}

export { TELEGRAM_PREVIEW_URL, TELEGRAM_NEWS_CHANNEL }
