import { contextBridge, ipcRenderer } from 'electron'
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
  pingServer: () => Promise<ServerStatus>
  fetchNews: () => Promise<NewsFeed>
  checkUpdate: () => Promise<UpdateBanner>
  play: () => Promise<unknown>
  repairPack: () => Promise<unknown>
  copyDiagnostics: () => Promise<string>
  openExternal: (url: string) => Promise<void>
  refreshManifest: () => Promise<unknown>
  onSyncProgress: (cb: (p: SyncProgress) => void) => () => void
}

const api: IkariaApi = {
  getState: () => ipcRenderer.invoke('app:getState'),
  updateSettings: (patch) => ipcRenderer.invoke('app:updateSettings', patch),
  setOffline: (nickname) => ipcRenderer.invoke('auth:setOffline', nickname),
  loginElyby: (username, password) => ipcRenderer.invoke('auth:elyby', username, password),
  pingServer: () => ipcRenderer.invoke('server:ping'),
  fetchNews: () => ipcRenderer.invoke('news:fetch'),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  play: () => ipcRenderer.invoke('play:start'),
  repairPack: () => ipcRenderer.invoke('pack:repair'),
  copyDiagnostics: () => ipcRenderer.invoke('diagnostics:copy'),
  openExternal: (url) => ipcRenderer.invoke('shell:openExternal', url),
  refreshManifest: () => ipcRenderer.invoke('manifest:refresh'),
  onSyncProgress: (cb) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: SyncProgress) => cb(payload)
    ipcRenderer.on('sync:progress', listener)
    return () => ipcRenderer.removeListener('sync:progress', listener)
  },
}

contextBridge.exposeInMainWorld('ikaria', api)
