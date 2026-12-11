import { describe, expect, it } from 'vitest'
import {
  installScreenLead,
  installScreenTitle,
  packProgressPhase,
} from '../shared/install-ui'

describe('install screen copy', () => {
  it('uses a separate verification title (not download/install)', () => {
    expect(
      installScreenTitle({ phase: 'verify', label: 'Проверяем сборку…' }),
    ).toBe('Проверка сборки')
    expect(installScreenLead({ phase: 'verify' })).toMatch(/Сверяем файлы/)
  })

  it('keeps existing download/install titles unchanged', () => {
    expect(
      installScreenTitle({ phase: 'pack', label: 'Обновляем сборку…' }),
    ).toBe('Обновляем сборку')
    expect(
      installScreenTitle({ phase: 'pack', label: 'Скачиваем моды…' }),
    ).toBe('Устанавливаем сборку')
    expect(
      installScreenTitle({ phase: 'minecraft', label: 'Скачиваем Minecraft…' }),
    ).toBe('Устанавливаем сборку')
    expect(
      installScreenTitle({ phase: 'java', label: 'Готовим Java…' }),
    ).toBe('Устанавливаем сборку')
    expect(installScreenLead({ phase: 'pack' })).toBe('Один раз, дальше запуск в один клик')
  })

  it('shows launch status when starting the game', () => {
    expect(
      installScreenTitle({ phase: 'launch', label: 'Запускаем игру…' }),
    ).toBe('Запускаем игру')
    expect(
      installScreenTitle({ phase: 'running', label: 'Игра запущена' }),
    ).toBe('Запускаем игру')
  })

  it('maps packwiz progress kind to SyncPhase', () => {
    expect(packProgressPhase('verify')).toBe('verify')
    expect(packProgressPhase('download')).toBe('pack')
    expect(packProgressPhase('done')).toBe('pack')
    expect(packProgressPhase(undefined)).toBe('pack')
  })
})
