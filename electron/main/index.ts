import { app, BrowserWindow, clipboard, ipcMain, nativeImage, shell } from 'electron'
import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { getSkinDataUrl } from '../services/skin-cache'
import {
  bootstrapPresence,
  cancelPlay,
  checkUpdateBanner,
  chooseGameFolder,
  clearProfile,
  copyDiagnostics,
  fetchNews,
  getInstallInfo,
  openGameFolder,
  getState,
  initOrchestrator,
  checkPackUpdate,
  loginElyby,
  play,
  refreshServerStatus,
  repairPack,
  setOfflineNickname,
  updateSettings,
} from '../services/orchestrator'
import { refreshManifest } from '../services/manifest'
import {
  getGameLog,
  onGameEvent,
  type GameEvent,
  pauseGameLogTail,
  resumeGameLogTail,
} from '../services/game-session'
import { disconnectDiscord } from '../services/discord-rpc'
import {
  getRecentLauncherLogs,
  initLauncherLog,
  launcherLog,
  onLauncherLog,
} from '../services/launcher-log'
import { createAutoUpdateService, type UpdaterLike } from '../services/auto-updater'
import type { AutoUpdateState, LauncherSettings } from '../../shared/types'
import { portableUserDataDir } from './portable'

process.env.ELECTRON_DISABLE_SECURITY_WARNINGS = 'true'

// Windows portable .exe: keep settings/logs/game next to the .exe (must run before app ready).
const portableData = portableUserDataDir(process.env, process.platform)
if (portableData) {
  mkdirSync(portableData, { recursive: true })
  app.setPath('userData', portableData)
}

let mainWindow: BrowserWindow | null = null

/**
 * App icon path. Packaged: copied to resources/icon.png via extraResources (used for the
 * window on Windows/Linux). Dev (`electron-vite dev` / `electron .`): build/icon.png.
 */
function getAppIconPath(): string | undefined {
  const candidates = app.isPackaged
    ? [join(process.resourcesPath, 'icon.png')]
    : [join(app.getAppPath(), 'build', 'icon.png'), join(process.cwd(), 'build', 'icon.png')]
  return candidates.find((p) => existsSync(p))
}

function loadAppIcon(): Electron.NativeImage | undefined {
  const path = getAppIconPath()
  if (!path) {
    launcherLog.warn('App icon not found')
    return undefined
  }
  const img = nativeImage.createFromPath(path)
  if (img.isEmpty()) {
    launcherLog.warn('App icon failed to load', { path })
    return undefined
  }
  return img
}

function broadcastLog(entry: unknown): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('launcher:log', entry)
  }
}

function broadcastGameEvent(event: GameEvent): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (event.kind === 'state') win.webContents.send('game:state', event.running)
    else win.webContents.send('game:log', event.event)
  }
}

function broadcastAutoUpdate(state: AutoUpdateState): void {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send('autoUpdate:state', state)
  }
}

/**
 * Автообновление (electron-updater): Windows и Linux AppImage. На macOS сервис ничего не
 * загружает — остаётся ручной баннер (update:check). Скачивание/установка только по кнопке.
 */
const autoUpdate = createAutoUpdateService({
  platform: process.platform,
  isPackaged: app.isPackaged,
  env: process.env,
  loadUpdater: async () => (await import('electron-updater')).autoUpdater as unknown as UpdaterLike,
  emit: broadcastAutoUpdate,
  log: {
    info: (msg, meta) => launcherLog.info(msg, meta),
    warn: (msg, meta) => launcherLog.warn(msg, meta),
    error: (msg, meta) => launcherLog.error(msg, meta),
  },
})

function createWindow(): void {
  const icon = loadAppIcon()
  mainWindow = new BrowserWindow({
    ...(icon ? { icon } : {}),
    width: 1280,
    height: 720,
    minWidth: 1100,
    minHeight: 640,
    title: 'Ikaria Launcher',
    backgroundColor: '#111820',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void mainWindow.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void mainWindow.loadFile(join(__dirname, '../renderer/index.html'))
  }

  mainWindow.webContents.once('did-finish-load', applyDevDockIcon)

  // The game keeps running without a window: stop polling its log, re-attach when reopened.
  resumeGameLogTail()
  mainWindow.on('closed', () => {
    mainWindow = null
    pauseGameLogTail()
  })
}

function registerIpc(): void {
  ipcMain.handle('app:getState', () => getState())
  ipcMain.handle('app:updateSettings', (_e, patch: Partial<LauncherSettings>) => updateSettings(patch))
  ipcMain.handle('auth:setOffline', (_e, nickname: string) => setOfflineNickname(nickname))
  ipcMain.handle('auth:elyby', (_e, username: string, password: string) => loginElyby(username, password))
  ipcMain.handle('auth:clear', () => clearProfile())
  ipcMain.handle('skin:get', (_e, name: string, provider: 'offline' | 'elyby') =>
    getSkinDataUrl(String(name), provider === 'elyby' ? 'elyby' : 'offline'),
  )
  ipcMain.handle('pack:checkUpdate', () => checkPackUpdate())
  ipcMain.handle('server:ping', () => refreshServerStatus())
  ipcMain.handle('news:fetch', () => fetchNews())
  ipcMain.handle('update:check', () => checkUpdateBanner())
  ipcMain.handle('autoUpdate:getState', () => autoUpdate.getState())
  ipcMain.handle('autoUpdate:download', () => autoUpdate.download())
  ipcMain.handle('autoUpdate:install', () => autoUpdate.install())
  ipcMain.handle('play:start', async () => {
    await play(mainWindow)
    return getState()
  })
  ipcMain.handle('play:cancel', () => cancelPlay())
  ipcMain.handle('pack:repair', async () => {
    await repairPack(mainWindow)
    return getState()
  })
  ipcMain.handle('game:installInfo', () => getInstallInfo())
  ipcMain.handle('game:openFolder', () => openGameFolder())
  ipcMain.handle('game:chooseFolder', () => chooseGameFolder(mainWindow))
  ipcMain.handle('diagnostics:copy', async () => {
    const text = await copyDiagnostics()
    clipboard.writeText(text)
    return text
  })
  ipcMain.handle('shell:openExternal', (_e, url: string) => shell.openExternal(url))
  ipcMain.handle('manifest:refresh', () => refreshManifest())
  ipcMain.handle('launcher:getRecentLogs', () => getRecentLauncherLogs())
  ipcMain.handle('game:getLog', () => getGameLog())
}

process.on('uncaughtException', (err) => {
  launcherLog.error('Uncaught exception', {
    error: err instanceof Error ? err.message : String(err),
    stack: err instanceof Error ? err.stack : undefined,
  })
})

process.on('unhandledRejection', (reason) => {
  const message =
    reason instanceof Error ? reason.message : typeof reason === 'string' ? reason : String(reason)
  launcherLog.error('Unhandled rejection', { error: message })
})

/**
 * macOS dock icon, dev runs only. A packaged .app already carries its icon
 * (CFBundleIconFile = icon.icns); overriding it at runtime with a flat PNG replaces the
 * bundle icon (breaks macOS 26 icon styling and user-set custom icons). In dev the bundle is
 * the stock Electron.app, so the dock would otherwise show the Electron logo.
 * Re-applied after the window appears because Electron/macOS can reset the tile then.
 */
function applyDevDockIcon(): void {
  if (process.platform !== 'darwin' || app.isPackaged) return
  const dockIcon = loadAppIcon()
  if (!dockIcon) return
  app.dock?.setIcon(dockIcon)
}

app.whenReady().then(async () => {
  initLauncherLog()
  onLauncherLog(broadcastLog)
  onGameEvent(broadcastGameEvent)
  applyDevDockIcon()
  initOrchestrator()
  registerIpc()
  await refreshManifest()
  createWindow()
  applyDevDockIcon()
  void bootstrapPresence()
  void autoUpdate.init()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
    applyDevDockIcon()
  })
})

app.on('window-all-closed', () => {
  void disconnectDiscord()
  if (process.platform !== 'darwin') app.quit()
})
