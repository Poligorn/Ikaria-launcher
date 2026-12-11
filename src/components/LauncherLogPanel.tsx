import { useEffect, useRef, useState } from 'react'
import type { LauncherLogEntry } from '@shared/launcher-log'

function formatTime(iso: string): string {
  try {
    const d = new Date(iso)
    return d.toLocaleTimeString('ru-RU', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    })
  } catch {
    return iso.slice(11, 19)
  }
}

interface Props {
  /** When true (new play/session), force auto-scroll to newest lines. */
  followSession?: boolean
}

export function LauncherLogPanel({ followSession = false }: Props) {
  const [entries, setEntries] = useState<LauncherLogEntry[]>([])
  const scrollerRef = useRef<HTMLDivElement | null>(null)
  const stickToBottom = useRef(true)

  useEffect(() => {
    if (followSession) stickToBottom.current = true
  }, [followSession])

  useEffect(() => {
    let cancelled = false
    void window.ikaria.getRecentLogs().then((recent) => {
      if (!cancelled && Array.isArray(recent)) {
        setEntries(recent)
        stickToBottom.current = true
      }
    })
    const unsubscribe = window.ikaria.onLauncherLog((entry) => {
      setEntries((prev) => {
        if (prev.some((e) => e.id === entry.id)) return prev
        const next = [...prev, entry]
        return next.length > 400 ? next.slice(next.length - 400) : next
      })
    })
    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [])

  useEffect(() => {
    const el = scrollerRef.current
    if (!el || !stickToBottom.current) return
    el.scrollTop = el.scrollHeight
  }, [entries])

  function onScroll(): void {
    const el = scrollerRef.current
    if (!el) return
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight
    stickToBottom.current = distance < 48
  }

  return (
    <aside className="log-panel" aria-label="Журнал лаунчера">
      <div className="log-panel-head">
        <h2 className="section-label">Журнал</h2>
        <span className="log-panel-hint">launcher-latest.log</span>
      </div>
      <div className="log-panel-body" ref={scrollerRef} onScroll={onScroll}>
        {entries.length === 0 ? (
          <div className="log-empty">Ожидание событий лаунчера…</div>
        ) : (
          entries.map((entry) => (
            <div key={entry.id} className={`log-line log-${entry.level}`}>
              <span className="log-time">{formatTime(entry.ts)}</span>
              <span className="log-level">{entry.level}</span>
              <span className="log-msg">
                {entry.message}
                {entry.meta ? ` ${JSON.stringify(entry.meta)}` : ''}
              </span>
            </div>
          ))
        )}
      </div>
    </aside>
  )
}
