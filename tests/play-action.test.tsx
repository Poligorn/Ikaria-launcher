import { isValidElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { SyncProgress } from '../shared/types'
import { PlayAction } from '../src/components/PlayAction'

const noop = () => undefined

type ButtonProps = { 'aria-label'?: string; className?: string; onClick?: () => void; children?: ReactNode }

/** First <button> in an element tree matching the predicate (PlayAction is a plain function component). */
function findButton(node: ReactNode, match: (p: ButtonProps) => boolean): ButtonProps | undefined {
  if (Array.isArray(node)) {
    for (const n of node) {
      const hit = findButton(n, match)
      if (hit) return hit
    }
    return undefined
  }
  if (!isValidElement(node)) return undefined
  const props = node.props as ButtonProps
  if (node.type === 'button' && match(props)) return props
  return findButton(props.children, match)
}
const base: SyncProgress = { phase: 'idle', label: 'Готово', current: 0, total: 5, percent: 0 }
const downloading: SyncProgress = {
  phase: 'pack',
  label: 'Скачиваем моды…',
  current: 4,
  total: 5,
  percent: 64,
  detail: '4 из 5 · Моды сборки · 48 / 74',
}

function html(over: Partial<Parameters<typeof PlayAction>[0]>): string {
  return renderToStaticMarkup(
    <PlayAction
      packVersion={undefined}
      busy={false}
      progress={base}
      error={null}
      onPlay={noop}
      onCancel={noop}
      {...over}
    />,
  )
}

describe('PlayAction (inline progress)', () => {
  it('idle first launch: «Скачать», helper text, no progress and no cancel', () => {
    const out = html({})
    expect(out).toContain('Скачать')
    expect(out).toContain('Выберите папку и установите сборку')
    expect(out).not.toContain('inline-progress')
    expect(out).not.toContain('play-cancel')
  })

  it('installed: «Играть»', () => {
    const out = html({ packVersion: '1.0.0' })
    expect(out).toContain('Играть')
    expect(out).not.toContain('inline-progress')
  })

  it('downloading: muted busy button, spinner, ×, thin track and the status row', () => {
    const out = html({ busy: true, progress: downloading })
    expect(out).toContain('is-busy')
    expect(out).toContain('disabled')
    expect(out).toContain('spinner')
    expect(out).toContain('Загрузка…')
    expect(out).toContain('aria-label="Отменить"')
    expect(out).toContain('>×<')
    expect(out).toContain('role="progressbar"')
    expect(out).toContain('aria-valuenow="64"')
    expect(out).toContain('width:64%')
    expect(out).toContain('4 из 5 · Моды сборки · 48 / 74')
    expect(out).toContain('>64%<')
    // helper text is replaced by the progress block
    expect(out).not.toContain('class="helper')
  })

  it('wires × to onCancel and the main button to onPlay', () => {
    let cancelled = 0
    let played = 0
    const busyTree = PlayAction({
      busy: true,
      progress: downloading,
      error: null,
      onPlay: () => void played++,
      onCancel: () => void cancelled++,
    })
    findButton(busyTree, (b) => b['aria-label'] === 'Отменить')?.onClick?.()
    expect(cancelled).toBe(1)
    expect(played).toBe(0)

    const idleTree = PlayAction({
      busy: false,
      progress: base,
      error: null,
      onPlay: () => void played++,
      onCancel: () => void cancelled++,
    })
    findButton(idleTree, (b) => b.className === 'bevel-btn')?.onClick?.()
    expect(played).toBe(1)
  })

  it('error: the button is active again (retry) and the message is inline', () => {
    const out = html({
      progress: { ...base, phase: 'error', label: 'Ошибка', error: 'Нет сети' },
      error: 'Нет сети',
    })
    expect(out).toContain('class="error-box"')
    expect(out).toContain('Нет сети')
    expect(out).toContain('Скачать')
    expect(out).not.toContain('inline-progress')
    expect(out).not.toMatch(/<button[^>]*disabled/)
  })

  it('shows the progress-event error even without a separate error string', () => {
    const out = html({ progress: { ...base, phase: 'error', label: 'Ошибка', error: 'Диск полон' } })
    expect(out).toContain('Диск полон')
  })
})
