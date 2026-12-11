import { app } from 'electron'
import { join } from 'node:path'
import { mkdirSync } from 'node:fs'

export function getUserDataRoot(): string {
  return app.getPath('userData')
}

export function getGameRoot(custom?: string): string {
  const root = custom || join(getUserDataRoot(), 'game')
  mkdirSync(root, { recursive: true })
  return root
}

export function getMinecraftFolder(customGameDir?: string): string {
  const folder = join(getGameRoot(customGameDir), 'minecraft')
  mkdirSync(folder, { recursive: true })
  return folder
}

export function getInstanceDir(customGameDir?: string): string {
  const folder = join(getGameRoot(customGameDir), 'instances', 'ikaria')
  mkdirSync(folder, { recursive: true })
  return folder
}

export function getJavaHome(customGameDir?: string): string {
  const folder = join(getGameRoot(customGameDir), 'java')
  mkdirSync(folder, { recursive: true })
  return folder
}

export function getSettingsPath(): string {
  return join(getUserDataRoot(), 'settings.json')
}

export function getInstalledMetaPath(customGameDir?: string): string {
  return join(getInstanceDir(customGameDir), 'installed.json')
}

export function getLogsDir(): string {
  const dir = join(getUserDataRoot(), 'logs')
  mkdirSync(dir, { recursive: true })
  return dir
}
