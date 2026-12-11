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
      installScreenTitle({ phase: 'java', label: 'Скачиваем Java 21…' }),
    ).toBe('Устанавливаем сборку')
    expect(
      installScreenTitle({ phase: 'neoforge', label: 'Устанавливаем NeoForge…' }),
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

  it('does not claim installation during checks when nothing is downloaded', () => {
    // Sequence from a real no-download launch (launcher-latest.log):
    const steps: Array<[Parameters<typeof installScreenTitle>[0], string]> = [
      [{ phase: 'manifest', label: 'Готовим…' }, 'Проверка сборки'],
      [{ phase: 'java', label: 'Проверяем Java 21…' }, 'Проверка сборки'],
      [{ phase: 'java', label: 'Java 21 готова' }, 'Проверка сборки'],
      [{ phase: 'minecraft', label: 'Готовим Minecraft…' }, 'Проверка сборки'],
      [{ phase: 'minecraft', label: 'Проверяем Minecraft…' }, 'Проверка сборки'],
      [{ phase: 'minecraft', label: 'Игра готова' }, 'Проверка сборки'],
      [{ phase: 'verify', label: 'Проверяем сборку…' }, 'Проверка сборки'],
      [{ phase: 'pack', label: 'Сборка актуальна' }, 'Проверка сборки'],
      [{ phase: 'launch', label: 'Запускаем игру…' }, 'Запускаем игру'],
    ]
    for (const [progress, expected] of steps) {
      expect(installScreenTitle(progress), `${progress.phase}: ${progress.label}`).toBe(expected)
    }
    expect(installScreenLead({ phase: 'manifest', label: 'Готовим…' })).toMatch(/Сверяем файлы/)
    expect(installScreenLead({ phase: 'minecraft', label: 'Проверяем Minecraft…' })).toMatch(
      /Сверяем файлы/,
    )
    expect(installScreenLead({ phase: 'minecraft', label: 'Скачиваем Minecraft…' })).toBe(
      'Один раз, дальше запуск в один клик',
    )
  })

  it('maps packwiz progress kind to SyncPhase', () => {
    expect(packProgressPhase('verify')).toBe('verify')
    expect(packProgressPhase('download')).toBe('pack')
    expect(packProgressPhase('done')).toBe('pack')
    expect(packProgressPhase(undefined)).toBe('pack')
  })
})
