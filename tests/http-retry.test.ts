import { describe, expect, it, vi } from 'vitest'
import {
  cleanIpcErrorMessage,
  computeBackoffMs,
  fetchWithRetry,
  githubFriendlyConcurrency,
  HttpStatusError,
  mapPool,
  parseRetryAfterMs,
} from '../shared/http'

describe('fetchWithRetry', () => {
  it('retries on 503 then succeeds', async () => {
    const calls: number[] = []
    const fetchImpl = vi.fn(async () => {
      calls.push(1)
      if (calls.length < 3) {
        return new Response('busy', {
          status: 503,
          headers: { 'retry-after': '0' },
        })
      }
      return new Response('ok', { status: 200 })
    }) as unknown as typeof fetch

    const res = await fetchWithRetry(
      'https://raw.githubusercontent.com/example/file.json',
      {},
      { fetchImpl, retries: 5, baseDelayMs: 1, jitter: 0 },
    )
    expect(await res.text()).toBe('ok')
    expect(fetchImpl).toHaveBeenCalledTimes(3)
  })

  it('retries on 429 respecting Retry-After', async () => {
    let n = 0
    const fetchImpl = vi.fn(async () => {
      n++
      if (n === 1) {
        return new Response('rate', {
          status: 429,
          headers: { 'retry-after': '0' },
        })
      }
      return new Response('ok', { status: 200 })
    }) as unknown as typeof fetch

    const res = await fetchWithRetry('https://example.com/a', {}, {
      fetchImpl,
      retries: 4,
      baseDelayMs: 1,
      jitter: 0,
    })
    expect(res.status).toBe(200)
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('throws HttpStatusError after exhausting retries', async () => {
    const fetchImpl = vi.fn(async () => new Response('x', { status: 503 })) as unknown as typeof fetch
    await expect(
      fetchWithRetry('https://example.com/x', {}, { fetchImpl, retries: 3, baseDelayMs: 1, jitter: 0 }),
    ).rejects.toBeInstanceOf(HttpStatusError)
    expect(fetchImpl).toHaveBeenCalledTimes(3)
  })
})

describe('helpers', () => {
  it('computes backoff and parses retry-after', () => {
    expect(computeBackoffMs(1, 100, 10_000, 0, () => 0)).toBe(100)
    expect(computeBackoffMs(3, 100, 10_000, 0, () => 0)).toBe(400)
    expect(parseRetryAfterMs('2', 100)).toBe(2000)
    expect(parseRetryAfterMs(null, 100)).toBe(100)
  })

  it('limits github concurrency', () => {
    expect(githubFriendlyConcurrency('https://raw.githubusercontent.com/a/b')).toBe(4)
    expect(githubFriendlyConcurrency('https://cdn.modrinth.com/x')).toBe(8)
  })

  it('runs mapPool with concurrency limit', async () => {
    let active = 0
    let maxActive = 0
    const items = [1, 2, 3, 4, 5, 6]
    const out = await mapPool(items, 2, async (n) => {
      active++
      maxActive = Math.max(maxActive, active)
      await new Promise((r) => setTimeout(r, 5))
      active--
      return n * 2
    })
    expect(out).toEqual([2, 4, 6, 8, 10, 12])
    expect(maxActive).toBeLessThanOrEqual(2)
  })

  it('strips Electron IPC error prefixes', () => {
    expect(
      cleanIpcErrorMessage(
        "Error invoking remote method 'play:start': Error: Скачивание не удалось: https://x (503)",
      ),
    ).toBe('Скачивание не удалось: https://x (503)')
    expect(cleanIpcErrorMessage(new Error('Error: boom'))).toBe('boom')
  })
})
