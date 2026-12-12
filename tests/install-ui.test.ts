import { describe, expect, it } from 'vitest'
import type { SyncProgress } from '../shared/types'
import {
  inlineProgressView,
  isInstallPhase,
  packProgressPhase,
  stageDetail,
} from '../shared/install-ui'

const p = (over: Partial<SyncProgress>): SyncProgress => ({
  phase: 'pack',
  label: 'Скачиваем моды…',
  current: 4,
  total: 5,
  ...over,
})

describe('isInstallPhase', () => {
  it('is true for every working phase and false for idle/running/error', () => {
    for (const ph of ['manifest', 'java', 'minecraft', 'neoforge', 'verify', 'pack', 'launch'] as const) {
      expect(isInstallPhase(ph), ph).toBe(true)
    }
    for (const ph of ['idle', 'running', 'error'] as const) {
      expect(isInstallPhase(ph), ph).toBe(false)
    }
  })
})

describe('stageDetail', () => {
  it('builds «4 из 5 · Моды сборки · 48 / 74»', () => {
    expect(stageDetail(4, 5, 'Моды сборки', { current: 48, total: 74 })).toBe(
      '4 из 5 · Моды сборки · 48 / 74',
    )
  })
  it('omits the counter when there is nothing to count', () => {
    expect(stageDetail(2, 5, 'Minecraft 1.21.1')).toBe('2 из 5 · Minecraft 1.21.1')
    expect(stageDetail(4, 5, 'Моды сборки', { current: 0, total: 1 })).toBe('4 из 5 · Моды сборки')
  })
})

describe('inlineProgressView', () => {
  it('is inactive when idle and not busy', () => {
    expect(inlineProgressView(p({ phase: 'idle', label: 'Готово' }), false).active).toBe(false)
  })

  it('shows the mockup state: «Загрузка…», 64%, stage · detail', () => {
    const v = inlineProgressView(
      p({ percent: 64, detail: '4 из 5 · Моды сборки · 48 / 74' }),
      true,
    )
    expect(v).toMatchObject({
      active: true,
      buttonLabel: 'Загрузка…',
      percent: 64,
      status: '4 из 5 · Моды сборки · 48 / 74',
      cancellable: true,
    })
  })

  it('is active during an install phase even if busy has not arrived yet', () => {
    expect(inlineProgressView(p({ phase: 'java' }), false).active).toBe(true)
  })

  it('clamps percent to 0..100 and derives it from current/total when absent', () => {
    expect(inlineProgressView(p({ percent: 140 }), true).percent).toBe(100)
    expect(inlineProgressView(p({ percent: -5 }), true).percent).toBe(0)
    expect(inlineProgressView(p({ percent: undefined, current: 1, total: 4 }), true).percent).toBe(25)
    expect(inlineProgressView(p({ percent: undefined, current: 0, total: 0 }), true).percent).toBe(0)
  })

  it('falls back to a readable status without detail', () => {
    expect(inlineProgressView(p({ detail: undefined }), true).status).toBe('4 из 5 · Скачиваем моды…')
    expect(inlineProgressView(p({ detail: undefined, total: 0 }), true).status).toBe('Подготовка…')
  })

  it('picks the button label by what is happening', () => {
    const label = (over: Partial<SyncProgress>) => inlineProgressView(p(over), true).buttonLabel
    expect(label({ phase: 'minecraft', label: 'Скачиваем Minecraft…' })).toBe('Загрузка…')
    expect(label({ phase: 'pack', label: 'Обновляем сборку…' })).toBe('Загрузка…')
    expect(label({ phase: 'neoforge', label: 'Устанавливаем NeoForge…' })).toBe('Установка…')
    expect(label({ phase: 'verify', label: 'Проверяем сборку…' })).toBe('Проверка…')
    expect(label({ phase: 'java', label: 'Проверяем Java 21…' })).toBe('Проверка…')
    expect(label({ phase: 'manifest', label: 'Готовим…' })).toBe('Проверка…')
    expect(label({ phase: 'pack', label: 'Сборка актуальна' })).toBe('Проверка…')
    expect(label({ phase: 'launch', label: 'Запускаем игру…' })).toBe('Запуск…')
  })

  it('cannot be cancelled once the game is starting', () => {
    expect(inlineProgressView(p({ phase: 'launch', label: 'Запускаем игру…' }), true).cancellable).toBe(false)
    expect(inlineProgressView(p({ phase: 'pack' }), true).cancellable).toBe(true)
  })
})

describe('packProgressPhase', () => {
  it('maps packwiz progress kind to SyncPhase', () => {
    expect(packProgressPhase('verify')).toBe('verify')
    expect(packProgressPhase('download')).toBe('pack')
    expect(packProgressPhase('done')).toBe('pack')
    expect(packProgressPhase(undefined)).toBe('pack')
  })
})
