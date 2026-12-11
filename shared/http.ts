/** Resilient HTTP helpers for Packwiz / GitHub CDN downloads. */

export const TRANSIENT_HTTP = new Set([429, 500, 502, 503, 504])

export const TRANSIENT_NETWORK_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
  'UND_ERR_ABORTED',
])

export interface RetryOptions {
  retries?: number
  baseDelayMs?: number
  maxDelayMs?: number
  jitter?: number
  signal?: AbortSignal
  /** Per-attempt timeout until response headers arrive (default 30 s). 0 disables. */
  timeoutMs?: number
  fetchImpl?: typeof fetch
  /** Called before each retry (attempt is 1-based after the failed try). */
  onRetry?: (info: { attempt: number; delayMs: number; error: unknown; url: string }) => void
}

export function isTransientError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false
  const e = err as { code?: string; cause?: { code?: string }; name?: string; message?: string }
  const code = e.code || e.cause?.code
  if (code && TRANSIENT_NETWORK_CODES.has(code)) return true
  if (e.name === 'TimeoutError') return true
  const msg = `${e.name ?? ''} ${e.message ?? ''} ${code ?? ''}`
  return /ECONNRESET|ETIMEDOUT|UND_ERR_|network|fetch failed|socket/i.test(msg)
}

export function parseRetryAfterMs(header: string | null, fallback: number): number {
  if (!header) return fallback
  const asInt = Number(header)
  if (Number.isFinite(asInt) && asInt >= 0) return asInt * 1000
  const date = Date.parse(header)
  if (Number.isFinite(date)) return Math.max(0, date - Date.now())
  return fallback
}

export function computeBackoffMs(
  attempt: number,
  baseDelayMs: number,
  maxDelayMs: number,
  jitter: number,
  random: () => number = Math.random,
): number {
  const exp = Math.min(maxDelayMs, baseDelayMs * 2 ** Math.max(0, attempt - 1))
  const j = exp * jitter * random()
  return Math.min(maxDelayMs, Math.round(exp + j))
}

export async function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return
  await new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'))
      return
    }
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      clearTimeout(t)
      reject(new DOMException('Aborted', 'AbortError'))
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}

export class HttpStatusError extends Error {
  readonly status: number
  readonly retryAfter: string | null
  constructor(status: number, url: string, retryAfter: string | null = null) {
    super(`Скачивание не удалось: ${url} (${status})`)
    this.name = 'HttpStatusError'
    this.status = status
    this.retryAfter = retryAfter
  }
}

/**
 * fetch with retries for transient HTTP / network failures.
 * attempt count = retries (default 5) total tries.
 */
export async function fetchWithRetry(
  url: string,
  init: RequestInit = {},
  options: RetryOptions = {},
): Promise<Response> {
  const retries = options.retries ?? 5
  const baseDelayMs = options.baseDelayMs ?? 400
  const maxDelayMs = options.maxDelayMs ?? 12_000
  const jitter = options.jitter ?? 0.35
  const fetchImpl = options.fetchImpl ?? fetch
  const timeoutMs = options.timeoutMs ?? 30_000
  let lastError: unknown

  for (let attempt = 1; attempt <= retries; attempt++) {
    if (options.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError')
    }
    try {
      const attemptSignal =
        timeoutMs > 0
          ? options.signal
            ? AbortSignal.any([options.signal, AbortSignal.timeout(timeoutMs)])
            : AbortSignal.timeout(timeoutMs)
          : options.signal
      const res = await fetchImpl(url, { ...init, redirect: 'follow', signal: attemptSignal })
      if (res.ok) return res
      if (TRANSIENT_HTTP.has(res.status) && attempt < retries) {
        const retryAfter = res.headers.get('retry-after')
        const fallback = computeBackoffMs(attempt, baseDelayMs, maxDelayMs, jitter)
        const delayMs = parseRetryAfterMs(retryAfter, fallback)
        options.onRetry?.({ attempt, delayMs, error: new HttpStatusError(res.status, url, retryAfter), url })
        await sleep(delayMs, options.signal)
        continue
      }
      throw new HttpStatusError(res.status, url, res.headers.get('retry-after'))
    } catch (err) {
      lastError = err
      if (err instanceof HttpStatusError) throw err
      if (options.signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      if (err instanceof DOMException && err.name === 'AbortError') throw err
      if (isTransientError(err) && attempt < retries) {
        const delayMs = computeBackoffMs(attempt, baseDelayMs, maxDelayMs, jitter)
        options.onRetry?.({ attempt, delayMs, error: err, url })
        await sleep(delayMs, options.signal)
        continue
      }
      throw err
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError))
}

export async function fetchTextWithRetry(
  url: string,
  options: RetryOptions = {},
): Promise<string> {
  const res = await fetchWithRetry(url, {}, options)
  return res.text()
}

/** Simple concurrency pool. */
export async function mapPool<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
  signal?: AbortSignal,
): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  const runners = Array.from({ length: Math.max(1, Math.min(concurrency, items.length || 1)) }, async () => {
    while (true) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError')
      const i = next++
      if (i >= items.length) return
      results[i] = await worker(items[i], i)
    }
  })
  await Promise.all(runners)
  return results
}

export function githubFriendlyConcurrency(url: string, defaultConcurrency = 8): number {
  try {
    const host = new URL(url).host
    if (host === 'raw.githubusercontent.com' || host === 'github.com' || host.endsWith('.github.com')) {
      return 4
    }
  } catch {
    /* ignore */
  }
  return defaultConcurrency
}

/** Strip Electron IPC invoke prefix from error messages. */
export function cleanIpcErrorMessage(err: unknown): string {
  const raw =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : String(err ?? 'Неизвестная ошибка')
  return raw
    .replace(/^Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^Error:\s*/i, '')
    .trim()
}
