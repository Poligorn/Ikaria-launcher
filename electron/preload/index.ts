import { contextBridge, ipcRenderer } from 'electron'
import type { GameLogEvent, GameLogSnapshot } from '../../shared/game-log'
import type { LauncherLogEntry } from '../../shared/launcher-log'
import type { PackUpdateInfo } from '../../shared/packwiz'
import type {
  AutoUpdateState,
  LauncherSettings,
  NewsFeed,
  PlayerProfile,
  ServerStatus,
  SyncProgress,
  UpdateBanner,
} from '../../shared/types'

export interface IkariaApi {
  getState: () => Promise<unknown>
  updateSettings: (patch: Partial<LauncherSettings>) => Promise<LauncherSettings>
  setOffline: (nickname: string) => Promise<PlayerProfile>
  loginElyby: (username: string, password: string) => Promise<PlayerProfile>
  clearProfile: () => Promise<LauncherSettings>
  /** Skin PNG as a data URL (cached), or null if the player has no skin. */
  getSkin: (name: string, provider: 'offline' | 'elyby') => Promise<string | null>
  pingServer: () => Promise<ServerStatus>
  fetchNews: () => Promise<NewsFeed>
  checkUpdate: () => Promise<UpdateBanner>
  /** Автообновление (Windows/Linux): текущее состояние. На macOS status = 'disabled'. */
  getAutoUpdateState: () => Promise<AutoUpdateState>
  /** Скачать найденное обновление (по кнопке пользователя). */
  downloadAutoUpdate: () => Promise<void>
  /** Закрыть лаунчер и установить скачанное обновление (по кнопке пользователя). */
  installAutoUpdate: () => Promise<void>
  onAutoUpdateState: (cb: (state: AutoUpdateState) => void) => () => void
  checkPackUpdate: () => Promise<PackUpdateInfo | null>
  play: () => Promise<unknown>
  cancelPlay: () => Promise<boolean>
  repairPack: () => Promise<unknown>
  chooseGameFolder: () => Promise<string | null>
  /** Open the modpack instance folder in Finder/Explorer (created if missing). */
  openGameFolder: () => Promise<string>
  /** Install location, free disk space there (bytes, null if unknown), and whether a pack is installed. */
  getInstallInfo: () => Promise<{ gameRoot: string; freeBytes: number | null; installed: boolean }>
  copyDiagnostics: () => Promise<string>
  openExternal: (url: string) => Promise<void>
  refreshManifest: () => Promise<unknown>
  onSyncProgress: (cb: (p: SyncProgress) => void) => () => void
  getRecentLogs: () => Promise<LauncherLogEntry[]>
  onLauncherLog: (cb: (entry: LauncherLogEntry) => void) => () => void
  /** Current tail of the game's latest.log (empty unless the game runs). */
  getGameLog: () => Promise<GameLogSnapshot>
  /** New lines of the game's latest.log while the game runs. */
  onGameLog: (cb: (event: GameLogEvent) => void) => () => void
  /** Game process started (true) / exited (false). */
  onGameState: (cb: (running: boolean) => void) => () => void
}

const api: IkariaApi = {
  getState: () => ipcRenderer.invoke('app:getState'),
  updateSettings: (patch) => ipcRenderer.invoke('app:updateSettings', patch),
  setOffline: (nickname) => ipcRenderer.invoke('auth:setOffline', nickname),
  loginElyby: (username, password) => ipcRenderer.invoke('auth:elyby', username, password),
  clearProfile: () => ipcRenderer.invoke('auth:clear'),
  getSkin: (name, provider) => ipcRenderer.invoke('skin:get', name, provider),
  pingServer: () => ipcRenderer.invoke('server:ping'),
  fetchNews: () => ipcRenderer.invoke('news:fetch'),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  getAutoUpdateState: () => ipcRenderer.invoke('autoUpdate:getState'),
  downloadAutoUpdate: () => ipcRenderer.invoke('autoUpdate:download'),
  installAutoUpdate: () => ipcRenderer.invoke('autoUpdate:install'),
  onAutoUpdateState: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: AutoUpdateState) => cb(payload)
    ipcRenderer.on('autoUpdate:state', listener)
    return () => ipcRenderer.removeListener('autoUpdate:state', listener)
  },
  checkPackUpdate: () => ipcRenderer.invoke('pack:checkUpdate'),
  play: () => ipcRenderer.invoke('play:start'),
  cancelPlay: () => ipcRenderer.invoke('play:cancel'),
  repairPack: () => ipcRenderer.invoke('pack:repair'),
  chooseGameFolder: () => ipcRenderer.invoke('game:chooseFolder'),
  getInstallInfo: () => ipcRenderer.invoke('game:installInfo'),
  openGameFolder: () => ipcRenderer.invoke('game:openFolder'),
  copyDiagnostics: () => ipcRenderer.invoke('diagnostics:copy'),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
  refreshManifest: () => ipcRenderer.invoke('manifest:refresh'),
  onSyncProgress: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: SyncProgress) => cb(payload)
    ipcRenderer.on('sync:progress', listener)
    return () => ipcRenderer.removeListener('sync:progress', listener)
  },
  getRecentLogs: () => ipcRenderer.invoke('launcher:getRecentLogs'),
  onLauncherLog: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: LauncherLogEntry) => cb(payload)
    ipcRenderer.on('launcher:log', listener)
    return () => ipcRenderer.removeListener('launcher:log', listener)
  },
  getGameLog: () => ipcRenderer.invoke('game:getLog'),
  onGameLog: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: GameLogEvent) => cb(payload)
    ipcRenderer.on('game:log', listener)
    return () => ipcRenderer.removeListener('game:log', listener)
  },
  onGameState: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, running: boolean) => cb(running)
    ipcRenderer.on('game:state', listener)
    return () => ipcRenderer.removeListener('game:state', listener)
  },
}

contextBridge.exposeInMainWorld('ikaria', api)
