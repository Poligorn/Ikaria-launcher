import { BrowserWindow, dialog, shell } from 'electron'
import { createOfflineProfile, createElybyProfile, validateNickname } from '../../shared/auth'
import { fetchTextWithRetry } from '../../shared/http'
import { applyMaintenance } from '../../shared/server-status'
import {
  DEFAULT_SETTINGS,
  LAUNCHER_VERSION,
  MIN_MEMORY_GB,
  type LauncherManifest,
  type LauncherSettings,
  type PlayerProfile,
  type ServerStatus,
  type SyncProgress,
  type UpdateBanner,
} from '../../shared/types'
import { compareSemver, getManifest, refreshManifest } from './manifest'
import { ensureJava21, detectJavaVersion, resolveJavaPath } from './java'
import { ensureMinecraftAndNeoForge } from './install-game'
import { syncPackwiz, readInstalledMeta, type PackSyncProgress } from './packwiz-sync'
import { launchGame } from './launch'
import { applyLowEndMode } from './low-end-mode'
import { beginGameSession, isGameRunning } from './game-session'
import { GAME_LOG_RELATIVE_PATH } from '../../shared/game-log'
import { pingMinecraftServer } from './server-ping'
import { loadSettings, saveSettings } from './settings-store'
import { setDiscordRpcConfig, setLauncherPresence } from './discord-rpc'
import { buildDiagnosticsReport, formatDiagnostics } from './diagnostics'
import { comparePackVersions, parsePackToml, type PackUpdateInfo } from '../../shared/packwiz'
import { packProgressPhase, stageDetail } from '../../shared/install-ui'
import { getGameRoot, getInstanceDir, getLogsDir, getUserDataRoot } from './paths'
import { loadNewsFeed } from './news-feed'
import { launcherLog } from './launcher-log'
import { arch, platform } from 'node:os'
import { join } from 'node:path'
import { freeSpaceBytes } from './disk-space'
import { openFolderEnsured } from './game-folder'

let settings: LauncherSettings = { ...DEFAULT_SETTINGS }
let profile: PlayerProfile | null = null
let busy = false
let playAbort: AbortController | null = null
let lastLoggedPhase: SyncProgress['phase'] | null = null

const STAGE_LABELS = [
  'Java 21',
  'Minecraft 1.21.1',
  'NeoForge',
  'Моды сборки',
  'Подготовка запуска',
] as const

function emit(win: BrowserWindow | null, channel: string, payload: unknown): void {
  win?.webContents.send(channel, payload)
}

function progress(win: BrowserWindow | null, p: SyncProgress): void {
  if (p.phase !== lastLoggedPhase) {
    lastLoggedPhase = p.phase
    const level = p.phase === 'error' ? 'error' : 'info'
    launcherLog[level](`UI stage: ${p.phase}`, {
      label: p.label,
      detail: p.detail,
      percent: p.percent,
      error: p.error,
    })
  }
  emit(win, 'sync:progress', p)
}

function phaseForStage(stageIndex: number): SyncProgress['phase'] {
  if (stageIndex <= 1) return 'java'
  if (stageIndex === 2) return 'minecraft'
  if (stageIndex === 3) return 'neoforge'
  if (stageIndex === 4) return 'pack'
  return 'launch'
}

function stageProgress(
  win: BrowserWindow | null,
  stageIndex: number,
  label: string,
  detail?: string,
  fraction = 0,
): void {
  const total = STAGE_LABELS.length
  const current = Math.min(total, Math.max(1, stageIndex))
  const pctBase = ((current - 1) / total) * 100
  const percent = Math.min(99, Math.round(pctBase + (fraction * 100) / total))
  progress(win, {
    phase: phaseForStage(stageIndex),
    label,
    current,
    total,
    percent,
    detail: detail ?? `${current} из ${total} · ${STAGE_LABELS[current - 1]}`,
  })
}

export function initOrchestrator(): void {
  settings = loadSettings()
  if (settings.nickname && validateNickname(settings.nickname) && settings.authProvider === 'offline') {
    try {
      profile = createOfflineProfile(settings.nickname)
    } catch {
      profile = null
    }
  }
  launcherLog.info('Launcher ready', {
    version: LAUNCHER_VERSION,
    platform: platform(),
    arch: arch(),
    userData: getUserDataRoot(),
    logsDir: getLogsDir(),
    gameRoot: getGameRoot(settings.gameDir),
    packChannel: settings.packChannel,
  })
}

export function getState() {
  const manifest = getManifest()
  const installed = readInstalledMeta(settings.gameDir)
  return {
    settings,
    profile,
    manifest,
    installed,
    launcherVersion: LAUNCHER_VERSION,
    busy,
    gameRunning: isGameRunning(),
    gamePath: getInstanceDir(settings.gameDir),
    gameRoot: getGameRoot(settings.gameDir),
    stageLabels: [...STAGE_LABELS],
  }
}

/**
 * Apply or revert «Режим для слабых ПК» for the installed instance. `clientMods` comes from
 * the latest Packwiz sync; without a fresh sync it falls back to the list saved in installed.json.
 * Never throws: failures are logged and must not block the launch.
 */
async function applyLowEnd(clientMods?: string[]): Promise<void> {
  try {
    const result = await applyLowEndMode({
      instanceDir: getInstanceDir(settings.gameDir),
      enabled: settings.lowEndMode,
      clientMods: clientMods ?? readInstalledMeta(settings.gameDir)?.clientMods,
    })
    launcherLog.info(settings.lowEndMode ? 'Low-end mode applied' : 'Low-end mode off', {
      disabled: result.disabled.length,
      restored: result.restored.length,
      kept: result.kept.map((k) => `${k.file} (${k.reason})`),
      modsSkipped: result.modsSkipped,
      sodium: result.sodium,
      errors: result.errors,
    })
  } catch (err) {
    launcherLog.error('Low-end mode failed', { error: err instanceof Error ? err.message : String(err) })
  }
}

export function updateSettings(patch: Partial<LauncherSettings>): LauncherSettings {
  const lowEndChanged = patch.lowEndMode !== undefined && patch.lowEndMode !== settings.lowEndMode
  settings = {
    ...settings,
    ...patch,
    memoryGb: Math.max(MIN_MEMORY_GB, Number(patch.memoryGb ?? settings.memoryGb) || MIN_MEMORY_GB),
    lowEndMode: patch.lowEndMode === undefined ? settings.lowEndMode : patch.lowEndMode === true,
  }
  saveSettings(settings)
  // Toggled in Settings: apply right away, unless a launch/sync is running (the pipeline applies it)
  // or the game is running (jars are in use; the next launch applies it).
  if (lowEndChanged && !busy && presenceMode !== 'game' && !isGameRunning()) void applyLowEnd()
  void setDiscordRpcConfig({
    enabled: settings.discordRpc,
    applicationId: getManifest().discord?.applicationId,
  }).then(() => refreshPresence())
  return settings
}

/** Last presence mode, re-applied when RPC is toggled on or the app id changes. */
let presenceMode: 'launcher' | 'game' = 'launcher'

async function refreshPresence(): Promise<void> {
  if (!settings.discordRpc) return
  try {
    const manifest = getManifest()
    const status = await getServerStatus(manifest)
    await setLauncherPresence(manifest, status, presenceMode)
  } catch {
    /* Discord not running → ignore */
  }
}

export function setOfflineNickname(nickname: string): PlayerProfile {
  const p = createOfflineProfile(nickname)
  profile = p
  updateSettings({ nickname, authProvider: 'offline' })
  return p
}

export async function loginElyby(username: string, password: string): Promise<PlayerProfile> {
  launcherLog.info('Ely.by login attempt', { username })
  try {
    const p = await createElybyProfile({ username, password })
    profile = p
    updateSettings({ nickname: p.name, authProvider: 'elyby', elybyUsername: username })
    launcherLog.info('Ely.by login ok', { name: p.name })
    return p
  } catch (err) {
    launcherLog.error('Ely.by login failed', {
      username,
      error: err instanceof Error ? err.message : String(err),
    })
    throw err
  }
}

export function clearProfile(): LauncherSettings {
  profile = null
  return updateSettings({ nickname: '', authProvider: 'offline', elybyUsername: undefined })
}

/** Ping the server and flag maintenance / whitelist mode (manifest flag, MOTD markers, max=0). */
async function getServerStatus(manifest: LauncherManifest): Promise<ServerStatus> {
  const status = await pingMinecraftServer(manifest.server.host, manifest.server.port)
  return applyMaintenance(status, manifest.server.maintenance === true)
}

export async function refreshServerStatus() {
  const m = getManifest()
  return getServerStatus(m)
}

export async function fetchNews() {
  const m = getManifest()
  return loadNewsFeed({
    newsUrl: m.newsUrl,
    channel: 'aeronautics_ikaria',
  })
}

export async function checkUpdateBanner(): Promise<UpdateBanner> {
  const manifest = await refreshManifest()
  const latest = manifest.latestLauncherVersion
  if (compareSemver(latest, LAUNCHER_VERSION) <= 0) {
    return { available: false }
  }
  let downloadUrl: string | undefined
  if (platform() === 'darwin') {
    downloadUrl = arch() === 'arm64' ? manifest.downloads.macArm64 : manifest.downloads.macX64
  } else if (platform() === 'win32') {
    downloadUrl = manifest.downloads.windows
  } else {
    downloadUrl = manifest.downloads.linuxAppImage
  }
  const { mirrorUrlForLauncherDownload } = await import('../../shared/download-mirror')
  return {
    available: true,
    latestVersion: latest,
    downloadUrl,
    mirrorDownloadUrl: downloadUrl ? mirrorUrlForLauncherDownload(downloadUrl) ?? undefined : undefined,
    message: `Доступна новая версия лаунчера ${latest}`,
  }
}

export function cancelPlay(): boolean {
  if (!playAbort) return false
  playAbort.abort()
  return true
}

export async function play(win: BrowserWindow | null): Promise<void> {
  if (busy) throw new Error('Уже выполняется подготовка')
  if (!profile) throw new Error('Сначала укажите игровой ник')

  busy = true
  playAbort = new AbortController()
  lastLoggedPhase = null
  const { signal } = playAbort
  const manifest = getManifest()
  launcherLog.info('Play pipeline started', {
    nickname: profile.name,
    provider: profile.provider,
    packChannel: settings.packChannel,
    memoryGb: settings.memoryGb,
    quickPlay: settings.quickPlay,
  })
  try {
    stageProgress(win, 1, 'Проверяем Java 21…', undefined, 0.1)
    await refreshManifest()

    const javaPath = await ensureJava21({
      customPath: settings.javaPath,
      gameDir: settings.gameDir,
      onProgress: (p) => stageProgress(win, 1, p.label, p.phase, p.phase === 'done' ? 1 : 0.5),
    })
    if (signal.aborted) throw new DOMException('Отменено', 'AbortError')

    const channel = settings.packChannel
    const packUrl = channel === 'dev' ? getManifest().pack.dev : getManifest().pack.stable

    stageProgress(win, 2, 'Готовим Minecraft…', undefined, 0.15)
    const packToml = await fetchTextWithRetry(packUrl, { signal, retries: 5 })
    const pack = parsePackToml(packToml)
    if (!pack.versions.neoforge) throw new Error('В pack.toml нет versions.neoforge')

    const installed = await ensureMinecraftAndNeoForge({
      minecraft: pack.versions.minecraft,
      neoforge: pack.versions.neoforge,
      javaPath,
      gameDir: settings.gameDir,
      onProgress: (p) => {
        const neo = /neoforge/i.test(p.label)
        stageProgress(
          win,
          neo ? 3 : 2,
          p.label,
          stageDetail(4, STAGE_LABELS.length, STAGE_LABELS[3], p),
          Math.min(1, p.current / Math.max(p.total, 1)),
        )
      },
    })
    if (signal.aborted) throw new DOMException('Отменено', 'AbortError')

    progress(win, {
      phase: 'verify',
      label: 'Проверяем сборку…',
      current: 4,
      total: 5,
      percent: 60,
      detail: '4 из 5 · Проверка сборки',
    })
    const sync = await syncPackwiz({
      packTomlUrl: packUrl,
      gameDir: settings.gameDir,
      allowCustomMods: settings.allowCustomMods,
      lowEndMode: settings.lowEndMode,
      signal,
      onProgress: (p: PackSyncProgress) => {
        const phase = packProgressPhase(p.kind)
        const fraction = Math.min(1, p.current / Math.max(p.total, 1))
        const pctBase = ((4 - 1) / STAGE_LABELS.length) * 100
        const percent = Math.min(99, Math.round(pctBase + (fraction * 100) / STAGE_LABELS.length))
        progress(win, {
          phase,
          label: p.label,
          current: 4,
          total: 5,
          percent,
          detail: stageDetail(4, STAGE_LABELS.length, STAGE_LABELS[3], p),
        })
      },
    })
    launcherLog.info('Packwiz sync finished', {
      packVersion: sync.pack.version,
      checked: sync.checked,
      verified: sync.verified,
      preserved: sync.preserved,
      downloaded: sync.downloaded,
      deleted: sync.deleted,
    })
    if (signal.aborted) throw new DOMException('Отменено', 'AbortError')

    // «Режим для слабых ПК»: Packwiz may have just downloaded/updated mods, so (re)apply the
    // mode every launch — disables client mods again or restores them when it is off.
    await applyLowEnd(sync.clientMods)

    progress(win, {
      phase: 'launch',
      label: 'Запускаем игру…',
      current: 5,
      total: 5,
      percent: 92,
      detail: sync.pack.version,
    })

    const host = settings.quickPlay
      ? `${manifest.server.host}${
          manifest.server.port && manifest.server.port !== 25565 ? `:${manifest.server.port}` : ''
        }`
      : undefined

    const launchStartedAt = Date.now()
    const gameProc = await launchGame({
      versionId: installed.versionId,
      javaPath,
      memoryGb: settings.memoryGb,
      profile: profile!,
      quickPlayHost: host,
      gameDir: settings.gameDir,
    })

    progress(win, {
      phase: 'running',
      label: 'Игра запущена',
      current: 5,
      total: 5,
      percent: 100,
      detail: 'Игра запущена',
    })
    launcherLog.info('Game process started', { versionId: installed.versionId })
    // The log panel switches to the game's latest.log until the process exits.
    beginGameSession(gameProc, {
      logPath: join(getInstanceDir(settings.gameDir), GAME_LOG_RELATIVE_PATH),
      startedAt: launchStartedAt,
    })
    const status = await getServerStatus(manifest)
    presenceMode = 'game'
    await setLauncherPresence(manifest, status, 'game')
    const backToLauncher = () => {
      if (presenceMode === 'launcher') return
      presenceMode = 'launcher'
      void refreshPresence()
    }
    gameProc.once('exit', backToLauncher)
    // The game may already have exited before the listener was attached.
    if (gameProc.exitCode !== null || gameProc.signalCode !== null) backToLauncher()
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      launcherLog.warn('Play cancelled by user')
      progress(win, {
        phase: 'idle',
        label: 'Отменено',
        current: 0,
        total: 5,
        percent: 0,
        detail: 'Отменено пользователем',
      })
      return
    }
    const message = err instanceof Error ? err.message : String(err)
    launcherLog.error('Play pipeline failed', { error: message })
    progress(win, {
      phase: 'error',
      label: 'Ошибка',
      current: 0,
      total: 5,
      percent: 0,
      error: message,
    })
    throw err
  } finally {
    busy = false
    playAbort = null
  }
}

/**
 * Lightweight «is there a new pack version?» check: fetches only pack.toml (a few hundred
 * bytes) and compares its version with installed.json. Returns null when offline.
 * Play always syncs anyway; this only drives the notice / «Обновить и играть» label.
 */
export async function checkPackUpdate(): Promise<PackUpdateInfo | null> {
  const manifest = getManifest()
  const packUrl = settings.packChannel === 'dev' ? manifest.pack.dev : manifest.pack.stable
  try {
    const raw = await fetchTextWithRetry(packUrl, { retries: 2, timeoutMs: 10_000 })
    const latest = parsePackToml(raw).version
    return comparePackVersions(readInstalledMeta(settings.gameDir)?.packVersion, latest)
  } catch (err) {
    launcherLog.warn('Pack update check failed', {
      error: err instanceof Error ? err.message : String(err),
    })
    return null
  }
}

export async function repairPack(win: BrowserWindow | null): Promise<void> {
  const channel = settings.packChannel
  const packUrl = channel === 'dev' ? getManifest().pack.dev : getManifest().pack.stable
  launcherLog.info('Repair pack started', { packChannel: channel })
  progress(win, { phase: 'pack', label: 'Чиним сборку…', current: 4, total: 5 })
  try {
    const sync = await syncPackwiz({
      packTomlUrl: packUrl,
      gameDir: settings.gameDir,
      allowCustomMods: settings.allowCustomMods,
      lowEndMode: settings.lowEndMode,
      repair: true,
      onProgress: (p) =>
        stageProgress(
          win,
          4,
          p.label,
          stageDetail(4, STAGE_LABELS.length, STAGE_LABELS[3], p),
          Math.min(1, p.current / Math.max(p.total, 1)),
        ),
    })
    launcherLog.info('Repair pack finished', {
      packVersion: sync.pack.version,
      checked: sync.checked,
      verified: sync.verified,
      preserved: sync.preserved,
      downloaded: sync.downloaded,
      deleted: sync.deleted,
    })
    await applyLowEnd(sync.clientMods)
    progress(win, {
      phase: 'idle',
      label: 'Сборка починена',
      current: 5,
      total: 5,
      percent: 100,
    })
  } catch (err) {
    launcherLog.error('Repair pack failed', {
      error: err instanceof Error ? err.message : String(err),
    })
    throw err
  }
}

/** «Папка игры» in the sidebar: the instance folder where the modpack is downloaded/unpacked. */
export async function openGameFolder(): Promise<string> {
  const dir = getInstanceDir(settings.gameDir)
  return openFolderEnsured(dir, (p) => shell.openPath(p))
}

/** For the first-install dialog: where the game goes and how much space is free there. */
export function getInstallInfo(): { gameRoot: string; freeBytes: number | null; installed: boolean } {
  const gameRoot = getGameRoot(settings.gameDir)
  return {
    gameRoot,
    freeBytes: freeSpaceBytes(gameRoot),
    installed: !!readInstalledMeta(settings.gameDir)?.packVersion,
  }
}

export async function chooseGameFolder(win: BrowserWindow | null): Promise<string | null> {
  const opts = {
    title: 'Папка игры',
    properties: ['openDirectory', 'createDirectory'] as Array<
      'openDirectory' | 'createDirectory'
    >,
    defaultPath: getGameRoot(settings.gameDir),
  }
  const result = win
    ? await dialog.showOpenDialog(win, opts)
    : await dialog.showOpenDialog(opts)
  if (result.canceled || !result.filePaths[0]) return null
  updateSettings({ gameDir: result.filePaths[0] })
  return result.filePaths[0]
}

export async function copyDiagnostics(): Promise<string> {
  let javaPath: string | undefined
  let javaVersion: number | undefined
  try {
    const resolved = await resolveJavaPath({
      customPath: settings.javaPath,
      gameDir: settings.gameDir,
    })
    javaPath = resolved.path
    javaVersion = resolved.version
    if (!javaVersion && javaPath) javaVersion = (await detectJavaVersion(javaPath)) ?? undefined
  } catch {
    /* ignore */
  }
  const report = buildDiagnosticsReport({ settings, profile: profile ?? undefined, javaPath, javaVersion })
  return formatDiagnostics(report)
}

export async function bootstrapPresence(): Promise<void> {
  const manifest = getManifest()
  await setDiscordRpcConfig({
    enabled: settings.discordRpc,
    applicationId: manifest.discord?.applicationId,
  })
  const status = await getServerStatus(manifest)
  presenceMode = 'launcher'
  await setLauncherPresence(manifest, status, 'launcher')
}
