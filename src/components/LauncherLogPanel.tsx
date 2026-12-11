import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import type { LauncherLogEntry } from '@shared/launcher-log'
import {
  LOG_PANEL_MIN_HEIGHT,
  LOG_PANEL_STORAGE_KEY,
  clampLogPanelHeight,
  logPanelMaxHeight,
  parseStoredLogPanelHeight,
} from '@shared/log-panel-height'

function readStoredHeight(): number | null {
  try {
    return parseStoredLogPanelHeight(window.localStorage.getItem(LOG_PANEL_STORAGE_KEY))
  } catch {
    return null // storage unavailable → automatic height
  }
}

function writeStoredHeight(height: number | null): void {
  try {
    if (height == null) window.localStorage.removeItem(LOG_PANEL_STORAGE_KEY)
    else window.localStorage.setItem(LOG_PANEL_STORAGE_KEY, String(height))
  } catch {
    /* ignore: the height just won't persist */
  }
}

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
  const panelRef = useRef<HTMLElement | null>(null)
  // null = automatic (fills the free space); number = user-chosen height in px.
  const [height, setHeight] = useState<number | null>(() => {
    const stored = readStoredHeight()
    return stored == null ? null : clampLogPanelHeight(stored, window.innerHeight)
  })
  const [dragging, setDragging] = useState(false)
  const drag = useRef<{ startY: number; startHeight: number } | null>(null)
  const heightRef = useRef(height)
  heightRef.current = height

  // Keep the saved height valid when the window shrinks.
  useEffect(() => {
    const onResize = () => {
      setHeight((h) => (h == null ? h : clampLogPanelHeight(h, window.innerHeight)))
    }
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const onHandleDown = useCallback((e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    const current = panelRef.current?.getBoundingClientRect().height ?? LOG_PANEL_MIN_HEIGHT
    drag.current = { startY: e.clientY, startHeight: current }
    e.currentTarget.setPointerCapture(e.pointerId)
    setDragging(true)
    e.preventDefault() // no text selection while dragging
  }, [])

  const onHandleMove = useCallback((e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    // The handle is the top edge: dragging up makes the panel taller.
    setHeight(clampLogPanelHeight(d.startHeight + (d.startY - e.clientY), window.innerHeight))
  }, [])

  const endDrag = useCallback((e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return
    drag.current = null
    setDragging(false)
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    writeStoredHeight(heightRef.current)
  }, [])

  const onHandleKey = useCallback((e: KeyboardEvent<HTMLDivElement>) => {
    const base = heightRef.current ?? panelRef.current?.getBoundingClientRect().height ?? 200
    let next: number | null | undefined
    if (e.key === 'ArrowUp') next = clampLogPanelHeight(base + 16, window.innerHeight)
    else if (e.key === 'ArrowDown') next = clampLogPanelHeight(base - 16, window.innerHeight)
    else if (e.key === 'Home' || e.key === 'Escape') next = null
    if (next === undefined) return
    e.preventDefault()
    setHeight(next)
    writeStoredHeight(next)
  }, [])

  const resetHeight = useCallback(() => {
    setHeight(null)
    writeStoredHeight(null)
  }, [])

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
    <aside
      ref={panelRef}
      className={`log-panel${height != null ? ' is-sized' : ''}${dragging ? ' is-resizing' : ''}`}
      style={height != null ? { height } : undefined}
      aria-label="Журнал лаунчера"
    >
      <div
        className="log-resize-handle"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Высота журнала"
        aria-valuemin={LOG_PANEL_MIN_HEIGHT}
        aria-valuemax={logPanelMaxHeight(window.innerHeight)}
        aria-valuenow={height ?? undefined}
        title="Потяните, чтобы изменить высоту. Двойной щелчок — сбросить"
        tabIndex={0}
        onPointerDown={onHandleDown}
        onPointerMove={onHandleMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onDoubleClick={resetHeight}
        onKeyDown={onHandleKey}
      />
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
