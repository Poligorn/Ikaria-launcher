import { BrowserWindow } from 'electron'
import { createOfflineProfile, createElybyProfile, validateNickname } from '../../shared/auth'
import {
  DEFAULT_SETTINGS,
  LAUNCHER_VERSION,
  MIN_MEMORY_GB,
  type LauncherSettings,
  type PlayerProfile,
  type SyncProgress,
  type UpdateBanner,
} from '../../shared/types'
import { compareSemver, getManifest, refreshManifest } from './manifest'
import { ensureJava21, detectJavaVersion, resolveJavaPath } from './java'
import { ensureMinecraftAndNeoForge } from './install-game'
import { syncPackwiz, readInstalledMeta } from './packwiz-sync'
import { launchGame } from './launch'
import { pingMinecraftServer } from './server-ping'
import { loadSettings, saveSettings } from './settings-store'
import { setDiscordRpcConfig, setLauncherPresence } from './discord-rpc'
import { buildDiagnosticsReport, formatDiagnostics } from './diagnostics'
import { emptyNewsFeed, parseNewsFeed } from '../../shared/news'
import { parsePackToml } from '../../shared/packwiz'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { app } from 'electron'
import { arch, platform } from 'node:os'

let settings: LauncherSettings = { ...DEFAULT_SETTINGS }
let profile: PlayerProfile | null = null
let busy = false

function emit(win: BrowserWindow | null, channel: string, payload: unknown): void {
  win?.webContents.send(channel, payload)
}

function progress(win: BrowserWindow | null, p: SyncProgress): void {
  emit(win, 'sync:progress', p)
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
  }
}

export function updateSettings(patch: Partial<LauncherSettings>): LauncherSettings {
  settings = {
    ...settings,
    ...patch,
    memoryGb: Math.max(MIN_MEMORY_GB, Number(patch.memoryGb ?? settings.memoryGb) || MIN_MEMORY_GB),
  }
  saveSettings(settings)
  void setDiscordRpcConfig({
    enabled: settings.discordRpc,
    applicationId: settings.discordApplicationId || getManifest().discord?.applicationId,
  })
  return settings
}

export function setOfflineNickname(nickname: string): PlayerProfile {
  const p = createOfflineProfile(nickname)
  profile = p
  updateSettings({ nickname, authProvider: 'offline' })
  return p
}

export async function loginElyby(username: string, password: string): Promise<PlayerProfile> {
  const p = await createElybyProfile({ username, password })
  profile = p
  updateSettings({ nickname: p.name, authProvider: 'elyby', elybyUsername: username })
  return p
}

export async function refreshServerStatus() {
  const m = getManifest()
  return pingMinecraftServer(m.server.host, m.server.port)
}

export async function fetchNews() {
  const m = getManifest()
  try {
    const res = await fetch(m.newsUrl, { signal: AbortSignal.timeout(8000) })
    if (res.ok) return parseNewsFeed(await res.json())
  } catch {
    /* fallback */
  }
  const localCandidates = [
    join(process.resourcesPath, 'news.json'),
    join(app.getAppPath(), 'public', 'news.json'),
  ]
  for (const path of localCandidates) {
    if (existsSync(path)) {
      try {
        return parseNewsFeed(JSON.parse(readFileSync(path, 'utf8')))
      } catch {
        /* continue */
      }
    }
  }
  return emptyNewsFeed()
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
  return {
    available: true,
    latestVersion: latest,
    downloadUrl,
    message: `Доступна новая версия лаунчера ${latest}`,
  }
}

export async function play(win: BrowserWindow | null): Promise<void> {
  if (busy) throw new Error('Уже выполняется подготовка')
  if (!profile) throw new Error('Сначала укажите игровой ник')

  busy = true
  const manifest = getManifest()
  try {
    progress(win, { phase: 'manifest', label: 'Читаем манифест…', current: 0, total: 5 })
    await refreshManifest()

    progress(win, { phase: 'java', label: 'Проверяем Java 21…', current: 1, total: 5 })
    const javaPath = await ensureJava21({
      customPath: settings.javaPath,
      gameDir: settings.gameDir,
      onProgress: (p) =>
        progress(win, {
          phase: 'java',
          label: p.label,
          current: 1,
          total: 5,
          detail: p.phase,
        }),
    })

    const channel = settings.packChannel
    const packUrl = channel === 'dev' ? getManifest().pack.dev : getManifest().pack.stable

    // Peek pack.toml for versions before full sync
    progress(win, { phase: 'minecraft', label: 'Готовим игру…', current: 2, total: 5 })
    const packRes = await fetch(packUrl)
    if (!packRes.ok) throw new Error(`Не удалось загрузить pack.toml (${packRes.status})`)
    const pack = parsePackToml(await packRes.text())
    if (!pack.versions.neoforge) throw new Error('В pack.toml нет versions.neoforge')

    const installed = await ensureMinecraftAndNeoForge({
      minecraft: pack.versions.minecraft,
      neoforge: pack.versions.neoforge,
      javaPath,
      gameDir: settings.gameDir,
      onProgress: (p) =>
        progress(win, {
          phase: p.label.includes('NeoForge') ? 'neoforge' : 'minecraft',
          label: p.label,
          current: 2,
          total: 5,
          detail: p.detail,
        }),
    })

    progress(win, { phase: 'pack', label: 'Синхронизируем сборку…', current: 3, total: 5 })
    const sync = await syncPackwiz({
      packTomlUrl: packUrl,
      gameDir: settings.gameDir,
      allowCustomMods: settings.allowCustomMods,
      onProgress: (p) =>
        progress(win, {
          phase: 'pack',
          label: p.label,
          current: 3,
          total: 5,
          detail: p.detail ? `${p.current}/${p.total} · ${p.detail}` : `${p.current}/${p.total}`,
        }),
    })

    progress(win, {
      phase: 'launch',
      label: 'Запускаем игру…',
      current: 4,
      total: 5,
      detail: sync.pack.version,
    })

    const host = settings.quickPlay
      ? `${manifest.server.host}${
          manifest.server.port && manifest.server.port !== 25565 ? `:${manifest.server.port}` : ''
        }`
      : undefined

    await launchGame({
      versionId: installed.versionId,
      javaPath,
      memoryGb: settings.memoryGb,
      profile: profile!,
      quickPlayHost: host,
      gameDir: settings.gameDir,
    })

    progress(win, { phase: 'running', label: 'Игра запущена', current: 5, total: 5 })
    const status = await pingMinecraftServer(manifest.server.host, manifest.server.port)
    await setLauncherPresence(manifest, status, 'game')
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err)
    progress(win, { phase: 'error', label: 'Ошибка', current: 0, total: 1, error: message })
    throw err
  } finally {
    busy = false
  }
}

export async function repairPack(win: BrowserWindow | null): Promise<void> {
  const channel = settings.packChannel
  const packUrl = channel === 'dev' ? getManifest().pack.dev : getManifest().pack.stable
  progress(win, { phase: 'pack', label: 'Чиним сборку…', current: 0, total: 1 })
  await syncPackwiz({
    packTomlUrl: packUrl,
    gameDir: settings.gameDir,
    allowCustomMods: settings.allowCustomMods,
    repair: true,
    onProgress: (p) =>
      progress(win, {
        phase: 'pack',
        label: p.label,
        current: p.current,
        total: Math.max(p.total, 1),
        detail: p.detail,
      }),
  })
  progress(win, { phase: 'idle', label: 'Сборка починена', current: 1, total: 1 })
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
    applicationId: settings.discordApplicationId || manifest.discord?.applicationId,
  })
  const status = await pingMinecraftServer(manifest.server.host, manifest.server.port)
  await setLauncherPresence(manifest, status, 'launcher')
}
