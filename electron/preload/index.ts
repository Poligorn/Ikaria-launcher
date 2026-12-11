import { contextBridge, ipcRenderer } from 'electron'
import type { LauncherLogEntry } from '../../shared/launcher-log'
import type { PackUpdateInfo } from '../../shared/packwiz'
import type {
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
  checkPackUpdate: () => Promise<PackUpdateInfo | null>
  play: () => Promise<unknown>
  cancelPlay: () => Promise<boolean>
  repairPack: () => Promise<unknown>
  chooseGameFolder: () => Promise<string | null>
  copyDiagnostics: () => Promise<string>
  openExternal: (url: string) => Promise<void>
  refreshManifest: () => Promise<unknown>
  onSyncProgress: (cb: (p: SyncProgress) => void) => () => void
  getRecentLogs: () => Promise<LauncherLogEntry[]>
  onLauncherLog: (cb: (entry: LauncherLogEntry) => void) => () => void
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
  checkPackUpdate: () => ipcRenderer.invoke('pack:checkUpdate'),
  play: () => ipcRenderer.invoke('play:start'),
  cancelPlay: () => ipcRenderer.invoke('play:cancel'),
  repairPack: () => ipcRenderer.invoke('pack:repair'),
  chooseGameFolder: () => ipcRenderer.invoke('game:chooseFolder'),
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
}

contextBridge.exposeInMainWorld('ikaria', api)
