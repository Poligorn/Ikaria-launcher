import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isValidElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { SidebarNav } from '../src/components/SidebarNav'
import { openFolderEnsured } from '../electron/services/game-folder'

type ButtonProps = { 'aria-label'?: string; title?: string; onClick?: () => void; children?: ReactNode }

/** The nav's <button> elements, in render order (SidebarNav is a plain function component). */
function buttons(tree: ReactElement): ReactElement<ButtonProps>[] {
  const out: ReactElement<ButtonProps>[] = []
  const walk = (node: ReactNode) => {
    if (Array.isArray(node)) return node.forEach(walk)
    if (!isValidElement(node)) return
    const el = node as ReactElement<ButtonProps>
    if (el.type === 'button') out.push(el)
    walk(el.props.children)
  }
  walk(tree)
  return out
}

const handlers = () => ({ onHome: vi.fn(), onSettings: vi.fn(), onOpenGameFolder: vi.fn() })

describe('sidebar «Папка игры»', () => {
  it('renders exactly between «Главная» and «Настройки»', () => {
    const html = renderToStaticMarkup(<SidebarNav tab="home" {...handlers()} />)
    const labels = [...html.matchAll(/aria-label="([^"]+)"/g)].map((m) => m[1])
    expect(labels).toEqual(['Главная', 'Папка игры', 'Настройки'])
    expect(html).toContain('title="Папка игры"')
    expect(html).toContain('<span>Папка игры</span>')
  })

  it('uses the same nav-btn style and is never shown as the active tab', () => {
    const html = renderToStaticMarkup(<SidebarNav tab="settings" {...handlers()} />)
    const folder = /<button[^>]*aria-label="Папка игры"[^>]*>/.exec(html)![0]
    expect(folder).toContain('class="nav-btn"')
    expect(html).toMatch(/class="nav-btn active"[^>]*aria-label="Настройки"/)
  })

  it('clicking it opens the game folder (and nothing else)', () => {
    const h = handlers()
    const [home, folder, settings] = buttons(SidebarNav({ tab: 'home', ...h }) as ReactElement)
    expect(folder.props['aria-label']).toBe('Папка игры')
    folder.props.onClick?.()
    expect(h.onOpenGameFolder).toHaveBeenCalledTimes(1)
    expect(h.onHome).not.toHaveBeenCalled()
    expect(h.onSettings).not.toHaveBeenCalled()
    home.props.onClick?.()
    settings.props.onClick?.()
    expect(h.onHome).toHaveBeenCalledTimes(1)
    expect(h.onSettings).toHaveBeenCalledTimes(1)
  })
})

describe('openFolderEnsured (backend of «Папка игры»)', () => {
  it('creates a missing instance folder before opening it', async () => {
    const root = mkdtempSync(join(tmpdir(), 'game-folder-'))
    try {
      const dir = join(root, 'instances', 'ikaria')
      const open = vi.fn(async (p: string) => (existsSync(p) ? '' : 'missing'))
      await expect(openFolderEnsured(dir, open)).resolves.toBe(dir)
      expect(open).toHaveBeenCalledWith(dir)
      expect(existsSync(dir)).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('reports an error returned by the file manager', async () => {
    const root = mkdtempSync(join(tmpdir(), 'game-folder-'))
    try {
      await expect(openFolderEnsured(root, async () => 'no handler')).rejects.toThrow('Не удалось открыть папку: no handler')
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
