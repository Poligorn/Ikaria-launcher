import { join } from 'node:path'

/** Folder created next to IkariaLauncher-portable.exe for settings, logs and the game. */
export const PORTABLE_DATA_DIR = 'IkariaLauncher-data'

/**
 * Windows portable build (electron-builder `portable` target): the launcher unpacks itself to
 * a temp dir on every start and sets PORTABLE_EXECUTABLE_DIR to the folder holding the .exe.
 * Keeping userData there makes the launcher truly portable (settings, logs, default game
 * folder travel with the .exe). Returns null for regular builds (macOS .app, dev).
 */
export function portableUserDataDir(
  env: Record<string, string | undefined>,
  platform: NodeJS.Platform,
): string | null {
  if (platform !== 'win32') return null
  const dir = env.PORTABLE_EXECUTABLE_DIR?.trim()
  return dir ? join(dir, PORTABLE_DATA_DIR) : null
}
