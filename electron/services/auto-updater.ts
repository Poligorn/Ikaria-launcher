/**
 * Автообновление лаунчера через electron-updater (Windows и Linux AppImage).
 *
 * Правила:
 *  - macOS: electron-updater не используется вообще (сборки не подписаны, а Squirrel.Mac
 *    требует подпись) — остаётся ручной баннер «Скачать» из launcher.json (checkUpdateBanner).
 *  - Никогда ничего не скачиваем и не ставим молча: autoDownload = false,
 *    autoInstallOnAppQuit = false. Скачивание и установка — только по кнопке пользователя.
 *  - Windows portable (.exe без установщика) не умеет обновлять себя: только проверяем версию
 *    и показываем ссылку на ручную загрузку. Полное автообновление — у NSIS-установщика.
 *  - Сборки не подписаны: проверку подписи отключаем, а любая ошибка превращается в понятное
 *    русское сообщение со ссылкой на ручную загрузку (лаунчер не падает).
 *
 * Модуль не импортирует electron / electron-updater напрямую (всё приходит через deps),
 * поэтому его можно тестировать без Electron.
 */
import type { AutoUpdateMode, AutoUpdateState } from '../../shared/types'
import { mirrorUrlForLauncherFile } from '../../shared/download-mirror'

export const GITHUB_OWNER = 'Poligorn'
export const GITHUB_REPO = 'ikaria-launcher'
export const RELEASES_LATEST_URL = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`

/** Ручная ссылка: страница конкретного релиза, если версия известна, иначе «latest». */
export function manualDownloadUrl(version?: string): string {
  return version
    ? `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/tag/v${version.replace(/^v/, '')}`
    : RELEASES_LATEST_URL
}

/** Минимальная поверхность autoUpdater, которая нам нужна (и которую подменяют тесты). */
export interface UpdaterLike {
  autoDownload: boolean
  autoInstallOnAppQuit: boolean
  autoRunAppAfterInstall?: boolean
  allowPrerelease?: boolean
  allowDowngrade?: boolean
  verifyUpdateCodeSignature?: (publisherNames: string[], path: string) => Promise<string | null>
  setFeedURL(options: { provider: 'github'; owner: string; repo: string }): void
  on(event: string, listener: (...args: any[]) => void): unknown
  checkForUpdates(): Promise<unknown>
  downloadUpdate(): Promise<unknown>
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void
}

export interface AutoUpdateDeps {
  platform: NodeJS.Platform
  isPackaged: boolean
  env: Record<string, string | undefined>
  /** Подгружает electron-updater лениво: на macOS и в dev-режиме он не загружается вовсе. */
  loadUpdater: () => Promise<UpdaterLike>
  emit: (state: AutoUpdateState) => void
  log?: {
    info: (msg: string, meta?: Record<string, unknown>) => void
    warn: (msg: string, meta?: Record<string, unknown>) => void
    error: (msg: string, meta?: Record<string, unknown>) => void
  }
}

/**
 * auto     — проверка, скачивание и установка из лаунчера (Windows NSIS, Linux AppImage);
 * manual   — только проверка версии + ссылка на ручную загрузку (Windows portable);
 * disabled — electron-updater не трогаем (macOS, dev-запуск, Linux не из AppImage).
 */
export function resolveAutoUpdateMode(
  platform: NodeJS.Platform,
  isPackaged: boolean,
  env: Record<string, string | undefined>,
): AutoUpdateMode {
  if (!isPackaged) return 'disabled'
  if (platform === 'win32') return env.PORTABLE_EXECUTABLE_FILE?.trim() ? 'manual' : 'auto'
  if (platform === 'linux') return env.APPIMAGE?.trim() ? 'auto' : 'disabled'
  return 'disabled' // darwin и всё остальное
}

const SIGNATURE_RE = /signature|signed|publisher|certificate|sha512 checksum mismatch|ERR_UPDATER_INVALID_SIGNATURE/i
const NETWORK_RE = /net::|ENOTFOUND|ETIMEDOUT|ECONNRESET|ECONNREFUSED|EAI_AGAIN|network|timeout|HttpError: 5|socket hang up/i

/** Понятное русское сообщение об ошибке обновления (без стектрейсов). */
export function describeUpdateError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err ?? '')
  if (SIGNATURE_RE.test(raw)) {
    return 'Не удалось проверить подпись обновления (сборка лаунчера не подписана). Скачайте новую версию вручную.'
  }
  if (NETWORK_RE.test(raw)) {
    return 'Нет соединения для загрузки обновления. Попробуйте позже или скачайте новую версию вручную.'
  }
  return 'Не удалось обновить лаунчер автоматически. Скачайте новую версию вручную.'
}

export interface AutoUpdateService {
  readonly mode: AutoUpdateMode
  getState(): AutoUpdateState
  /** Инициализирует electron-updater и сразу проверяет обновления. На macOS — ничего не делает. */
  init(): Promise<void>
  check(): Promise<void>
  /** Скачать найденное обновление (только по действию пользователя, только mode = auto). */
  download(): Promise<void>
  /** Закрыть лаунчер и запустить установщик (только после скачивания, по действию пользователя). */
  install(): void
}

export function createAutoUpdateService(deps: AutoUpdateDeps): AutoUpdateService {
  const mode = resolveAutoUpdateMode(deps.platform, deps.isPackaged, deps.env)
  const log = deps.log
  let updater: UpdaterLike | null = null
  let state: AutoUpdateState = { status: mode === 'disabled' ? 'disabled' : 'idle', mode }

  function set(next: Omit<AutoUpdateState, 'mode'>): void {
    state = { ...next, mode }
    deps.emit(state)
  }

  function mirrorFallback(version?: string): string | undefined {
    if (!version) return undefined
    const v = version.replace(/^v/, '')
    if (deps.platform === 'win32') {
      const file = mode === 'manual'
        ? `IkariaLauncher-${v}-win-portable.exe`
        : `IkariaLauncher-${v}-win-setup.exe`
      return mirrorUrlForLauncherFile(file)
    }
    if (deps.platform === 'linux') return mirrorUrlForLauncherFile(`IkariaLauncher-${v}-linux.AppImage`)
    return undefined
  }

  function fail(err: unknown): void {
    const message = describeUpdateError(err)
    log?.error('Auto-update failed', { error: err instanceof Error ? err.message : String(err) })
    if (state.status === 'error' && state.message === message) return
    set({
      status: 'error',
      version: state.version,
      message,
      fallbackUrl: manualDownloadUrl(state.version),
      mirrorFallbackUrl: mirrorFallback(state.version),
    })
  }

  function wire(u: UpdaterLike): void {
    u.on('checking-for-update', () => set({ status: 'checking' }))
    u.on('update-available', (info: { version?: string }) => {
      const version = info?.version
      log?.info('Launcher update available', { version })
      set({
        status: 'available',
        version,
        fallbackUrl: manualDownloadUrl(version),
        mirrorFallbackUrl: mirrorFallback(version),
      })
    })
    u.on('update-not-available', () => set({ status: 'idle' }))
    u.on('download-progress', (p: { percent?: number }) => {
      const percent = Math.max(0, Math.min(100, Math.round(p?.percent ?? 0)))
      set({
        status: 'downloading',
        version: state.version,
        percent,
        fallbackUrl: state.fallbackUrl,
        mirrorFallbackUrl: state.mirrorFallbackUrl,
      })
    })
    u.on('update-downloaded', (info: { version?: string }) => {
      const version = info?.version ?? state.version
      set({
        status: 'downloaded',
        version,
        percent: 100,
        fallbackUrl: manualDownloadUrl(version),
        mirrorFallbackUrl: mirrorFallback(version),
      })
    })
    u.on('error', (err: unknown) => {
      // Ошибка фоновой проверки (нет сети, GitHub недоступен) не должна пугать пользователя
      // баннером: логируем и остаёмся «без обновления».
      if (state.status === 'checking' || state.status === 'idle') {
        log?.warn('Launcher update check failed', {
          error: err instanceof Error ? err.message : String(err),
        })
        set({ status: 'idle' })
        return
      }
      fail(err)
    })
  }

  return {
    mode,
    getState: () => state,

    async init() {
      if (mode === 'disabled' || updater) return
      try {
        const u = await deps.loadUpdater()
        // Никогда не скачиваем и не ставим без подтверждения пользователя.
        u.autoDownload = false
        u.autoInstallOnAppQuit = false
        u.autoRunAppAfterInstall = true
        u.allowPrerelease = false
        u.allowDowngrade = false
        // Portable-сборка не содержит app-update.yml, поэтому источник задаём явно.
        u.setFeedURL({ provider: 'github', owner: GITHUB_OWNER, repo: GITHUB_REPO })
        // Сборки не подписаны (нет publisherName): пропускаем проверку подписи Windows.
        if (deps.platform === 'win32' && 'verifyUpdateCodeSignature' in u) {
          u.verifyUpdateCodeSignature = async () => null
        }
        wire(u)
        updater = u
      } catch (err) {
        log?.error('electron-updater init failed', { error: err instanceof Error ? err.message : String(err) })
        set({ status: 'disabled' })
        return
      }
      await this.check()
    },

    async check() {
      if (!updater) return
      try {
        await updater.checkForUpdates()
      } catch (err) {
        log?.warn('Launcher update check failed', { error: err instanceof Error ? err.message : String(err) })
        if (state.status === 'checking') set({ status: 'idle' })
      }
    },

    async download() {
      if (!updater || mode !== 'auto' || state.status !== 'available') return
      set({
        status: 'downloading',
        version: state.version,
        percent: 0,
        fallbackUrl: state.fallbackUrl,
        mirrorFallbackUrl: state.mirrorFallbackUrl,
      })
      try {
        await updater.downloadUpdate()
      } catch (err) {
        fail(err)
      }
    },

    install() {
      if (!updater || mode !== 'auto' || state.status !== 'downloaded') return
      try {
        // isSilent = false: установщик виден пользователю; isForceRunAfter = true: запуск после.
        updater.quitAndInstall(false, true)
      } catch (err) {
        fail(err)
      }
    },
  }
}
