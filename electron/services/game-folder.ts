import { mkdirSync } from 'node:fs'

/** Opens a folder in Finder/Explorer; resolves to '' on success or an error message (shell.openPath). */
export type FolderOpener = (path: string) => Promise<string>

/**
 * Open the folder the launcher downloads and unpacks the modpack into. The instance folder
 * may not exist before the first install, so it is created first: the file manager then
 * opens exactly that folder instead of failing.
 */
export async function openFolderEnsured(dir: string, open: FolderOpener): Promise<string> {
  mkdirSync(dir, { recursive: true })
  const error = await open(dir)
  if (error) throw new Error(`Не удалось открыть папку: ${error}`)
  return dir
}
